import base64
import random
import string
from datetime import datetime
from typing import List, Optional
from fastapi import APIRouter, Body, Depends, File, HTTPException, Response, UploadFile
from sqlalchemy import update
from sqlalchemy.orm import Session
from app.core.database import get_db
from app.core.security import get_current_user, require_roles
from app.models.models import (
    Patient,
    Referral,
    ReferralAttachment,
    ReferralRequirement,
    Hospital,
    HospitalResource,
    PHCCenter,
    ReferralStatus,
    ReferralEvent,
    Ambulance,
    User,
    UserRole,
    ACTIVE_REFERRAL_STATUSES,
)
from app.schemas.schemas import (
    ClinicalParseRequest,
    HandoverVerifyRequest,
    ReferralAttachmentOut,
    ReferralCompleteRequest,
    ReferralCreate,
    ReferralOut,
    HospitalCandidate,
    ReferralEventOut,
)
from app.services.clinical_parser import clinical_parser
from app.services.notification_service import notification_service
from app.services.scoring_engine import calculate_hospital_score, compute_hospital_surge_forecast
from app.services.rerouting_engine import evaluate_rerouting
from app.services.audit_service import log_referral_event
from app.services.ambulance_dispatch import AmbulanceDispatchEngine
from app.websocket.connection_manager import ws_manager

router = APIRouter(prefix="/referrals", tags=["Referrals"])


def generate_referral_code() -> str:
    digits = "".join(random.choices(string.digits, k=4))
    return f"REF-2026-{digits}"


def _release_hospital_reservation(db: Session, ref: Referral):
    if not ref.assigned_hospital_id:
        return
    hosp = db.query(Hospital).filter(Hospital.id == ref.assigned_hospital_id).first()
    if not hosp or not hosp.resources:
        return
    reqs = ref.requirements
    if reqs and reqs.requires_icu and (hosp.resources.icu_reserved or 0) > 0:
        hosp.resources.icu_reserved -= 1
    if reqs and reqs.requires_ventilator and (hosp.resources.ventilators_reserved or 0) > 0:
        hosp.resources.ventilators_reserved -= 1


def _authorize_referral_view(user: User, ref: Referral):
    if user.role in (UserRole.COMMAND_CENTER, UserRole.ADMIN):
        return
    if user.role == UserRole.PHC_DOCTOR:
        if user.associated_entity_id and ref.phc_id != user.associated_entity_id:
            raise HTTPException(status_code=403, detail="Not authorized to view referrals from another PHC")
        return
    if user.role == UserRole.HOSPITAL_STAFF:
        if user.associated_entity_id and ref.assigned_hospital_id != user.associated_entity_id:
            raise HTTPException(status_code=403, detail="Not authorized to view referrals not assigned to your hospital")
        return
    if user.role == UserRole.AMBULANCE_OPERATOR:
        if user.associated_entity_id and ref.assigned_ambulance_id != user.associated_entity_id:
            raise HTTPException(status_code=403, detail="Not authorized to view another ambulance's referral")
        return


@router.post("/parse-clinical")
async def parse_clinical_text(
    payload: ClinicalParseRequest,
    current_user: User = Depends(get_current_user),
):
    """Run hybrid AI/Rule clinical extraction on symptoms & vitals prior to referral submission."""
    vitals = {
        "spo2": payload.spo2,
        "heart_rate": payload.heart_rate,
        "blood_pressure": payload.blood_pressure,
    }
    return await clinical_parser.parse_symptoms_async(payload.symptoms, vitals)


@router.post("", response_model=ReferralOut)
async def create_referral(
    referral_in: ReferralCreate,
    current_user: User = Depends(
        require_roles([UserRole.PHC_DOCTOR, UserRole.COMMAND_CENTER, UserRole.ADMIN])
    ),
    db: Session = Depends(get_db),
):
    phc_id = referral_in.phc_id
    if current_user.role == UserRole.PHC_DOCTOR and current_user.associated_entity_id:
        phc_id = current_user.associated_entity_id

    phc = db.query(PHCCenter).filter(PHCCenter.id == phc_id).first()
    if not phc:
        raise HTTPException(status_code=404, detail="PHC Center not found")

    patient = Patient(
        name=referral_in.patient_name,
        age=referral_in.age,
        gender=referral_in.gender,
        contact_number=referral_in.contact_number,
        abha_id=referral_in.abha_id,
        medical_history=referral_in.medical_history,
    )
    db.add(patient)
    db.commit()
    db.refresh(patient)

    vitals = {
        "spo2": referral_in.spo2,
        "heart_rate": referral_in.heart_rate,
        "blood_pressure": referral_in.blood_pressure,
    }
    parsed = await clinical_parser.parse_symptoms_async(referral_in.symptoms, vitals)

    code = generate_referral_code()
    handover_pin = f"{random.randint(1000, 9999)}"
    referral = Referral(
        referral_code=code,
        patient_id=patient.id,
        phc_id=phc.id,
        origin_doctor_id=current_user.id,
        emergency_type=parsed["emergency_type"],
        priority=parsed["priority"],
        symptoms=referral_in.symptoms,
        spo2=referral_in.spo2,
        heart_rate=referral_in.heart_rate,
        blood_pressure=referral_in.blood_pressure,
        notes=referral_in.notes,
        handover_pin=handover_pin,
        status=ReferralStatus.PENDING,
    )
    db.add(referral)
    db.commit()
    db.refresh(referral)

    reqs = ReferralRequirement(
        referral_id=referral.id,
        requires_icu=(
            referral_in.requires_icu
            if referral_in.requires_icu is not None
            else parsed["requires_icu"]
        ),
        requires_ventilator=(
            referral_in.requires_ventilator
            if referral_in.requires_ventilator is not None
            else parsed["requires_ventilator"]
        ),
        requires_oxygen=(
            referral_in.requires_oxygen
            if referral_in.requires_oxygen is not None
            else parsed["requires_oxygen"]
        ),
        requires_emergency_physician=(
            referral_in.requires_emergency_physician
            if referral_in.requires_emergency_physician is not None
            else parsed["requires_emergency_physician"]
        ),
        specialist_type=(
            referral_in.specialist_type
            if referral_in.specialist_type is not None
            else parsed["specialist_type"]
        ),
    )
    db.add(reqs)
    db.commit()

    log_referral_event(
        db=db,
        referral_id=referral.id,
        event_type="REFERRAL_CREATED",
        description=f"Referral created at {phc.name} for patient {patient.name} ({parsed['emergency_type']}).",
        actor_id=current_user.id,
    )

    await ws_manager.publish_event(
        channel=f"phc/{phc.id}",
        event_type="REFERRAL_CREATED",
        data={
            "referral_id": referral.id,
            "referral_code": code,
            "phc_id": phc.id,
            "phc_name": phc.name,
            "emergency_type": parsed["emergency_type"],
            "priority": parsed["priority"],
            "status": ReferralStatus.PENDING.value,
        },
        extra_channels=["command-center"],
    )

    return db.query(Referral).filter(Referral.id == referral.id).first()


@router.get("/phc/{phc_id}/list", response_model=List[ReferralOut])
def get_phc_referrals(
    phc_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    if current_user.role == UserRole.PHC_DOCTOR and current_user.associated_entity_id:
        if current_user.associated_entity_id != phc_id:
            raise HTTPException(status_code=403, detail="Cannot access referrals from another PHC")
    elif current_user.role not in (UserRole.COMMAND_CENTER, UserRole.ADMIN, UserRole.PHC_DOCTOR):
        raise HTTPException(status_code=403, detail="Unauthorized for PHC referrals")

    return (
        db.query(Referral)
        .filter(Referral.phc_id == phc_id)
        .order_by(Referral.created_at.desc())
        .all()
    )


@router.get("/history/summary")
def get_completed_records_summary(
    entity_type: str,
    entity_id: Optional[str] = None,
    period: str = "all",
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Return day, month, year, and all-time completed/cancelled referral records for PHC, Hospital, or Ambulance."""
    etype = entity_type.lower().strip()
    if etype not in ("phc", "hospital", "ambulance"):
        raise HTTPException(status_code=400, detail="entity_type must be phc, hospital, or ambulance")

    target_id = entity_id or current_user.associated_entity_id
    if current_user.role == UserRole.PHC_DOCTOR:
        if etype != "phc" or (current_user.associated_entity_id and target_id != current_user.associated_entity_id):
            raise HTTPException(status_code=403, detail="Unauthorized for another facility's records")
    elif current_user.role == UserRole.HOSPITAL_STAFF:
        if etype != "hospital" or (current_user.associated_entity_id and target_id != current_user.associated_entity_id):
            raise HTTPException(status_code=403, detail="Unauthorized for another hospital's records")
    elif current_user.role == UserRole.AMBULANCE_OPERATOR:
        if etype != "ambulance" or (current_user.associated_entity_id and target_id != current_user.associated_entity_id):
            raise HTTPException(status_code=403, detail="Unauthorized for another ambulance's records")

    q = db.query(Referral).filter(
        Referral.status.in_([ReferralStatus.COMPLETED, ReferralStatus.CANCELLED])
    )
    if etype == "phc" and target_id:
        q = q.filter(Referral.phc_id == target_id)
    elif etype == "hospital" and target_id:
        q = q.filter(Referral.assigned_hospital_id == target_id)
    elif etype == "ambulance" and target_id:
        q = q.filter(Referral.assigned_ambulance_id == target_id)

    all_closed = q.order_by(Referral.updated_at.desc()).all()
    now = datetime.utcnow()

    today_count = 0
    month_count = 0
    year_count = 0
    completed_count = 0
    cancelled_count = 0
    ratings = []
    daily_buckets = {}
    monthly_buckets = {}
    yearly_buckets = {}
    filtered_records = []

    for ref in all_closed:
        ts = ref.completed_at or ref.updated_at or ref.created_at
        if ref.status == ReferralStatus.COMPLETED:
            completed_count += 1
        else:
            cancelled_count += 1
        if ref.feedback_rating:
            ratings.append(ref.feedback_rating)

        if ts:
            is_year = ts.year == now.year
            is_month = is_year and ts.month == now.month
            is_day = is_month and ts.day == now.day
            if is_day:
                today_count += 1
            if is_month:
                month_count += 1
            if is_year:
                year_count += 1

            d_key = ts.strftime("%Y-%m-%d")
            m_key = ts.strftime("%Y-%m")
            y_key = ts.strftime("%Y")
            daily_buckets[d_key] = daily_buckets.get(d_key, 0) + 1
            monthly_buckets[m_key] = monthly_buckets.get(m_key, 0) + 1
            yearly_buckets[y_key] = yearly_buckets.get(y_key, 0) + 1
        else:
            is_day = is_month = is_year = False

        p = period.lower().strip()
        include = (
            p == "all"
            or (p == "day" and is_day)
            or (p == "month" and is_month)
            or (p == "year" and is_year)
        )
        if include:
            filtered_records.append({
                "id": ref.id,
                "referral_code": ref.referral_code,
                "patient_name": ref.patient.name if ref.patient else "Patient",
                "emergency_type": ref.emergency_type,
                "priority": ref.priority,
                "status": ref.status.value,
                "outcome_status": ref.outcome_status,
                "outcome_notes": ref.outcome_notes,
                "feedback_rating": ref.feedback_rating,
                "phc_name": ref.phc.name if ref.phc else None,
                "hospital_name": ref.hospital.name if ref.hospital else None,
                "created_at": ref.created_at,
                "completed_at": ref.completed_at or ref.updated_at,
            })

    return {
        "entity_type": etype,
        "entity_id": target_id,
        "period": period,
        "summary": {
            "today_count": today_count,
            "this_month_count": month_count,
            "this_year_count": year_count,
            "all_time_count": len(all_closed),
            "completed_count": completed_count,
            "cancelled_count": cancelled_count,
            "avg_rating": round(sum(ratings) / len(ratings), 2) if ratings else None,
        },
        "breakdowns": {
            "daily": [{"label": k, "count": v} for k, v in sorted(daily_buckets.items(), reverse=True)[:14]],
            "monthly": [{"label": k, "count": v} for k, v in sorted(monthly_buckets.items(), reverse=True)[:12]],
            "yearly": [{"label": k, "count": v} for k, v in sorted(yearly_buckets.items(), reverse=True)],
        },
        "records": filtered_records[:100],
    }


@router.get("/{id}", response_model=ReferralOut)
def get_referral(
    id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    ref = db.query(Referral).filter(Referral.id == id).first()
    if not ref:
        raise HTTPException(status_code=404, detail="Referral not found")
    _authorize_referral_view(current_user, ref)
    return ref


@router.get("/{id}/events", response_model=List[ReferralEventOut])
def get_referral_events(
    id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    ref = db.query(Referral).filter(Referral.id == id).first()
    if not ref:
        raise HTTPException(status_code=404, detail="Referral not found")
    _authorize_referral_view(current_user, ref)
    events = (
        db.query(ReferralEvent)
        .filter(ReferralEvent.referral_id == id)
        .order_by(ReferralEvent.timestamp.desc())
        .all()
    )
    actor_ids = {ev.actor_id for ev in events if ev.actor_id}
    users_by_id = (
        {u.id: u for u in db.query(User).filter(User.id.in_(actor_ids)).all()}
        if actor_ids
        else {}
    )
    enriched = []
    for ev in events:
        actor = users_by_id.get(ev.actor_id) if ev.actor_id else None
        enriched.append({
            "id": ev.id,
            "referral_id": ev.referral_id,
            "event_type": ev.event_type,
            "description": ev.description,
            "actor_id": ev.actor_id,
            "actor_name": actor.full_name if actor else "System Engine",
            "actor_role": actor.role.value if actor else "SYSTEM",
            "timestamp": ev.timestamp,
        })
    return enriched


@router.get("/ambulance/{ambulance_id}/active", response_model=Optional[ReferralOut])
def get_active_ambulance_referral(
    ambulance_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    if current_user.role == UserRole.AMBULANCE_OPERATOR and current_user.associated_entity_id:
        if current_user.associated_entity_id != ambulance_id:
            raise HTTPException(status_code=403, detail="Cannot view another ambulance's active referral")

    ref = (
        db.query(Referral)
        .filter(
            Referral.assigned_ambulance_id == ambulance_id,
            Referral.status.in_(ACTIVE_REFERRAL_STATUSES),
        )
        .order_by(Referral.created_at.desc())
        .first()
    )
    return ref


@router.post("/{id}/recommendations", response_model=List[HospitalCandidate])
async def get_hospital_recommendations(
    id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    ref = db.query(Referral).filter(Referral.id == id).first()
    if not ref:
        raise HTTPException(status_code=404, detail="Referral not found")
    _authorize_referral_view(current_user, ref)

    phc_lat = ref.phc.latitude if ref.phc else 18.8286
    phc_lon = ref.phc.longitude if ref.phc else 74.3789
    reqs = ref.requirements

    hospitals = db.query(Hospital).filter(Hospital.is_active == True).all()
    active_refs = db.query(Referral).filter(Referral.status.in_(ACTIVE_REFERRAL_STATUSES)).all()
    surge_map = compute_hospital_surge_forecast(hospitals, active_refs)

    candidates = []
    for hosp in hospitals:
        if not hosp.resources:
            continue
        inbound_icu_cnt = surge_map.get(hosp.id, {}).get("inbound_icu_referrals", 0)
        candidate_data = calculate_hospital_score(
            hospital=hosp,
            requirements=reqs,
            phc_lat=phc_lat,
            phc_lon=phc_lon,
            inbound_icu_count=inbound_icu_cnt,
        )
        candidates.append(candidate_data)

    candidates.sort(key=lambda x: x["score"], reverse=True)

    await ws_manager.publish_event(
        channel=f"phc/{ref.phc_id}",
        event_type="HOSPITAL_RECOMMENDED",
        data={
            "referral_id": ref.id,
            "referral_code": ref.referral_code,
            "top_hospital_id": candidates[0]["hospital_id"] if candidates else None,
            "top_hospital_name": candidates[0]["hospital_name"] if candidates else None,
            "candidates_count": len(candidates),
        },
        extra_channels=["command-center"],
    )
    return candidates


@router.post("/{id}/accept")
async def accept_referral_hospital(
    id: str,
    hospital_id: str,
    ambulance_id: Optional[str] = None,
    current_user: User = Depends(
        require_roles([UserRole.PHC_DOCTOR, UserRole.HOSPITAL_STAFF, UserRole.COMMAND_CENTER, UserRole.ADMIN])
    ),
    db: Session = Depends(get_db),
):
    ref = db.query(Referral).filter(Referral.id == id).first()
    hosp = db.query(Hospital).filter(Hospital.id == hospital_id).first()

    if not ref or not hosp or not hosp.resources:
        raise HTTPException(status_code=404, detail="Referral or Hospital not found")

    if ref.status in (ReferralStatus.COMPLETED, ReferralStatus.CANCELLED):
        raise HTTPException(status_code=400, detail=f"Referral is already {ref.status.value}")

    # Atomically reserve required ICU/Ventilator beds using conditional UPDATE so concurrent
    # requests cannot double-book the last available resource.
    reqs = ref.requirements
    req_icu = bool(reqs and reqs.requires_icu)
    req_vent = bool(reqs and reqs.requires_ventilator)
    req_oxy = bool(reqs and reqs.requires_oxygen)

    if req_oxy and not hosp.resources.oxygen_available:
        raise HTTPException(status_code=409, detail=f"{hosp.name} does not currently have oxygen support")

    already_assigned_same_hospital = ref.assigned_hospital_id == hosp.id
    if not already_assigned_same_hospital:
        # Release any prior reservation if switching before transit
        if ref.assigned_hospital_id:
            _release_hospital_reservation(db, ref)

        if req_icu or req_vent:
            stmt = update(HospitalResource).where(HospitalResource.hospital_id == hosp.id)
            values = {}
            if req_icu:
                stmt = stmt.where(
                    (HospitalResource.icu_total - HospitalResource.icu_occupied - HospitalResource.icu_reserved) >= 1
                )
                values["icu_reserved"] = HospitalResource.icu_reserved + 1
            if req_vent:
                stmt = stmt.where(
                    (HospitalResource.ventilators_total - HospitalResource.ventilators_occupied - HospitalResource.ventilators_reserved) >= 1
                )
                values["ventilators_reserved"] = HospitalResource.ventilators_reserved + 1
            res_update = db.execute(stmt.values(**values))
            if res_update.rowcount == 0:
                db.rollback()
                raise HTTPException(
                    status_code=409,
                    detail=f"Critical resource conflict: {hosp.name} no longer has an unreserved ICU bed or ventilator available",
                )

    ref.assigned_hospital_id = hosp.id
    ref.status = ReferralStatus.HOSPITAL_ACCEPTED

    # Smart dispatch using AmbulanceDispatchEngine
    if not ref.assigned_ambulance_id:
        chosen_amb = None
        if ambulance_id:
            chosen_amb = db.query(Ambulance).filter(Ambulance.id == ambulance_id, Ambulance.is_available == True).first()
        if not chosen_amb:
            phc_lat = ref.phc.latitude if ref.phc else hosp.latitude
            phc_lon = ref.phc.longitude if ref.phc else hosp.longitude
            ranked = AmbulanceDispatchEngine.rank_available_ambulances(
                db=db,
                phc_lat=phc_lat,
                phc_lon=phc_lon,
                requires_ventilator=req_vent,
                requires_oxygen=req_oxy,
                patient_criticality=ref.priority or "CRITICAL",
            )
            if ranked:
                chosen_amb = db.query(Ambulance).filter(Ambulance.id == ranked[0]["ambulance_id"]).first()

        if chosen_amb:
            ref.assigned_ambulance_id = chosen_amb.id
            chosen_amb.is_available = False
            ref.status = ReferralStatus.AMBULANCE_ASSIGNED

    db.commit()
    db.refresh(hosp.resources)

    amb_info = ref.assigned_ambulance_id if ref.assigned_ambulance_id else "Pending Dispatch"
    log_referral_event(
        db=db,
        referral_id=ref.id,
        event_type="HOSPITAL_ACCEPTED",
        description=f"Referral assigned to {hosp.name} with atomic resource reservation. Ambulance: {amb_info}",
        actor_id=current_user.id,
    )

    event_payload = {
        "referral_id": ref.id,
        "referral_code": ref.referral_code,
        "patient_name": ref.patient.name if ref.patient else "Patient",
        "phc_id": ref.phc_id,
        "hospital_id": hosp.id,
        "hospital_name": hosp.name,
        "ambulance_id": ref.assigned_ambulance_id,
        "status": ref.status.value,
    }

    extra_channels = [f"phc/{ref.phc_id}"]
    if ref.assigned_ambulance_id:
        extra_channels.append(f"ambulance/{ref.assigned_ambulance_id}")

    await ws_manager.publish_event(
        channel=f"hospital/{hosp.id}",
        event_type="REFERRAL_ACCEPTED",
        data=event_payload,
        extra_channels=extra_channels,
    )

    if ref.assigned_ambulance_id:
        await ws_manager.publish_event(
            channel=f"ambulance/{ref.assigned_ambulance_id}",
            event_type="AMBULANCE_ASSIGNED",
            data=event_payload,
            extra_channels=[f"phc/{ref.phc_id}", f"hospital/{hosp.id}"],
        )

    await ws_manager.publish_event(
        channel=f"hospital/{hosp.id}",
        event_type="RESOURCE_CHANGED",
        data={
            "hospital_id": hosp.id,
            "hospital_name": hosp.name,
            "icu_available": hosp.resources.icu_available,
            "icu_reserved": hosp.resources.icu_reserved,
            "ventilators_available": hosp.resources.ventilators_available,
            "oxygen_available": hosp.resources.oxygen_available,
        },
        extra_channels=["network"],
    )

    return {
        "status": "success",
        "referral_id": ref.id,
        "hospital_id": hosp.id,
        "hospital_name": hosp.name,
        "ambulance_id": ref.assigned_ambulance_id,
        "referral_status": ref.status.value,
    }


@router.post("/{id}/hospital-decision")
async def hospital_accept_or_reject(
    id: str,
    action: str,
    reason: Optional[str] = None,
    current_user: User = Depends(
        require_roles([UserRole.HOSPITAL_STAFF, UserRole.COMMAND_CENTER, UserRole.ADMIN])
    ),
    db: Session = Depends(get_db),
):
    ref = db.query(Referral).filter(Referral.id == id).first()
    if not ref:
        raise HTTPException(status_code=404, detail="Referral not found")
    if (
        current_user.role == UserRole.HOSPITAL_STAFF
        and current_user.associated_entity_id
        and ref.assigned_hospital_id != current_user.associated_entity_id
    ):
        raise HTTPException(status_code=403, detail="Only assigned hospital staff may respond")

    action_norm = action.upper().strip()
    if action_norm not in ("ACCEPT", "REJECT"):
        raise HTTPException(status_code=400, detail="action must be ACCEPT or REJECT")

    hosp_id = ref.assigned_hospital_id
    hosp = db.query(Hospital).filter(Hospital.id == hosp_id).first() if hosp_id else None

    extra_channels = [f"phc/{ref.phc_id}"]
    if ref.assigned_ambulance_id:
        extra_channels.append(f"ambulance/{ref.assigned_ambulance_id}")

    if action_norm == "ACCEPT":
        if ref.status == ReferralStatus.PENDING:
            ref.status = ReferralStatus.HOSPITAL_ACCEPTED
        log_referral_event(
            db=db,
            referral_id=ref.id,
            event_type="HOSPITAL_CONFIRMED",
            description=f"{hosp.name if hosp else 'Hospital'} confirmed readiness to receive patient.",
            actor_id=current_user.id,
        )
        db.commit()
        await ws_manager.publish_event(
            channel=f"hospital/{hosp_id}" if hosp_id else "command-center",
            event_type="HOSPITAL_ACCEPTED",
            data={
                "referral_id": ref.id,
                "referral_code": ref.referral_code,
                "hospital_id": hosp_id,
                "hospital_name": hosp.name if hosp else None,
                "status": ref.status.value,
            },
            extra_channels=extra_channels,
        )
        return {"status": "accepted", "referral_status": ref.status.value}

    # REJECT flow: release reservation and automatically trigger reroute evaluation to next best hospital
    _release_hospital_reservation(db, ref)
    db.commit()

    log_referral_event(
        db=db,
        referral_id=ref.id,
        event_type="HOSPITAL_REJECTED",
        description=f"{hosp.name if hosp else 'Hospital'} declined referral. Reason: {reason or 'Capacity unavailable'}",
        actor_id=current_user.id,
    )

    reroute_result = None
    if hosp_id:
        reroute_result = await evaluate_rerouting(
            db=db,
            referral_id=ref.id,
            exclude_hospital_ids={hosp_id},
            force_new=True,
            force_reroute=True,
        )

    if not reroute_result or not reroute_result.get("recommended_hospital_id") or reroute_result.get("decision") != "REROUTE":
        ref.assigned_hospital_id = None
        ref.status = ReferralStatus.PENDING
        db.commit()

    await ws_manager.publish_event(
        channel=f"hospital/{hosp_id}" if hosp_id else "command-center",
        event_type="HOSPITAL_REJECTED",
        data={
            "referral_id": ref.id,
            "referral_code": ref.referral_code,
            "hospital_id": hosp_id,
            "hospital_name": hosp.name if hosp else None,
            "reason": reason or "Capacity unavailable",
            "status": ref.status.value,
            "recommended_hospital_id": reroute_result.get("recommended_hospital_id") if reroute_result else None,
            "recommended_hospital_name": reroute_result.get("recommended_hospital_name") if reroute_result else None,
        },
        extra_channels=extra_channels,
    )
    if hosp and hosp.resources:
        await ws_manager.publish_event(
            channel=f"hospital/{hosp.id}",
            event_type="RESOURCE_CHANGED",
            data={
                "hospital_id": hosp.id,
                "hospital_name": hosp.name,
                "icu_available": hosp.resources.icu_available,
                "icu_reserved": hosp.resources.icu_reserved,
                "ventilators_available": hosp.resources.ventilators_available,
                "oxygen_available": hosp.resources.oxygen_available,
            },
            extra_channels=["network"],
        )
    return {"status": "rejected", "referral_status": ref.status.value}


@router.post("/{id}/attachments", response_model=ReferralAttachmentOut)
async def upload_referral_attachment(
    id: str,
    file: UploadFile = File(...),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    ref = db.query(Referral).filter(Referral.id == id).first()
    if not ref:
        raise HTTPException(status_code=404, detail="Referral not found")
    _authorize_referral_view(current_user, ref)

    allowed_types = {"image/png", "image/jpeg", "image/webp", "application/pdf", "text/plain"}
    content_type = (file.content_type or "application/octet-stream").lower()
    if content_type not in allowed_types:
        raise HTTPException(status_code=400, detail="Allowed formats: PNG, JPEG, WEBP, PDF, TXT")

    raw = await file.read()
    if len(raw) == 0 or len(raw) > 2 * 1024 * 1024:
        raise HTTPException(status_code=400, detail="Attachment must be between 1 byte and 2 MB")

    att = ReferralAttachment(
        referral_id=ref.id,
        file_name=(file.filename or "clinical-report")[:255],
        content_type=content_type,
        file_size=len(raw),
        data_base64=base64.b64encode(raw).decode("ascii"),
        uploaded_by_user_id=current_user.id,
    )
    db.add(att)
    db.commit()
    db.refresh(att)

    log_referral_event(
        db=db,
        referral_id=ref.id,
        event_type="ATTACHMENT_ADDED",
        description=f"Clinical report attached: {att.file_name} ({att.content_type})",
        actor_id=current_user.id,
    )
    return att


@router.get("/{id}/attachments", response_model=List[ReferralAttachmentOut])
def list_referral_attachments(
    id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    ref = db.query(Referral).filter(Referral.id == id).first()
    if not ref:
        raise HTTPException(status_code=404, detail="Referral not found")
    _authorize_referral_view(current_user, ref)
    return (
        db.query(ReferralAttachment)
        .filter(ReferralAttachment.referral_id == id)
        .order_by(ReferralAttachment.created_at.desc())
        .all()
    )


@router.get("/{id}/attachments/{att_id}")
def download_referral_attachment(
    id: str,
    att_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    ref = db.query(Referral).filter(Referral.id == id).first()
    if not ref:
        raise HTTPException(status_code=404, detail="Referral not found")
    _authorize_referral_view(current_user, ref)

    att = (
        db.query(ReferralAttachment)
        .filter(ReferralAttachment.id == att_id, ReferralAttachment.referral_id == id)
        .first()
    )
    if not att:
        raise HTTPException(status_code=404, detail="Attachment not found")

    raw = base64.b64decode(att.data_base64)
    return Response(
        content=raw,
        media_type=att.content_type,
        headers={"Content-Disposition": f'inline; filename="{att.file_name}"'},
    )


@router.post("/{id}/verify-handover")
async def verify_patient_handover(
    id: str,
    payload: HandoverVerifyRequest,
    current_user: User = Depends(
        require_roles([UserRole.HOSPITAL_STAFF, UserRole.COMMAND_CENTER, UserRole.ADMIN])
    ),
    db: Session = Depends(get_db),
):
    ref = db.query(Referral).filter(Referral.id == id).first()
    if not ref:
        raise HTTPException(status_code=404, detail="Referral not found")
    if (
        current_user.role == UserRole.HOSPITAL_STAFF
        and current_user.associated_entity_id
        and ref.assigned_hospital_id != current_user.associated_entity_id
    ):
        raise HTTPException(status_code=403, detail="Only assigned hospital staff may verify handover")
    if ref.handover_pin and payload.pin.strip() != ref.handover_pin:
        raise HTTPException(status_code=400, detail="Invalid 4-digit handover PIN")

    ref.handover_verified_at = datetime.utcnow()
    db.commit()

    log_referral_event(
        db=db,
        referral_id=ref.id,
        event_type="HANDOVER_VERIFIED",
        description=f"ER patient handover verified via 4-digit PIN for {ref.referral_code}.",
        actor_id=current_user.id,
    )

    extra_channels = [f"phc/{ref.phc_id}"]
    if ref.assigned_hospital_id:
        extra_channels.append(f"hospital/{ref.assigned_hospital_id}")
    if ref.assigned_ambulance_id:
        extra_channels.append(f"ambulance/{ref.assigned_ambulance_id}")
    await ws_manager.publish_event(
        channel="command-center",
        event_type="HANDOVER_VERIFIED",
        data={
            "referral_id": ref.id,
            "referral_code": ref.referral_code,
            "handover_verified_at": ref.handover_verified_at.isoformat(),
        },
        extra_channels=extra_channels,
    )
    return {
        "referral_id": ref.id,
        "handover_verified_at": ref.handover_verified_at,
        "status": "VERIFIED",
    }


@router.post("/{id}/complete")
async def complete_referral(
    id: str,
    payload: Optional[ReferralCompleteRequest] = Body(default=None),
    current_user: User = Depends(
        require_roles(
            [
                UserRole.HOSPITAL_STAFF,
                UserRole.AMBULANCE_OPERATOR,
                UserRole.PHC_DOCTOR,
                UserRole.COMMAND_CENTER,
                UserRole.ADMIN,
            ]
        )
    ),
    db: Session = Depends(get_db),
):
    ref = db.query(Referral).filter(Referral.id == id).first()
    if not ref:
        raise HTTPException(status_code=404, detail="Referral not found")

    # Convert reservation into actual occupancy safely (or release reservation cleanly)
    _release_hospital_reservation(db, ref)
    ref.status = ReferralStatus.COMPLETED
    ref.completed_at = datetime.utcnow()
    if payload:
        ref.outcome_status = payload.outcome_status or "ADMITTED_STABILIZED"
        ref.outcome_notes = payload.outcome_notes
        ref.feedback_rating = payload.feedback_rating
    elif not ref.outcome_status:
        ref.outcome_status = "ADMITTED_STABILIZED"

    if ref.assigned_ambulance_id:
        amb = db.query(Ambulance).filter(Ambulance.id == ref.assigned_ambulance_id).first()
        if amb:
            amb.is_available = True
            amb.connection_status = "OFFLINE"

    db.commit()

    outcome_summary = f"Outcome: {ref.outcome_status}"
    if ref.feedback_rating:
        outcome_summary += f" (Rating {ref.feedback_rating}/5)"
    if ref.outcome_notes:
        outcome_summary += f" — {ref.outcome_notes}"

    log_referral_event(
        db=db,
        referral_id=ref.id,
        event_type="REFERRAL_COMPLETED",
        description=f"Patient admitted at hospital ER bay. Reserved resources reconciled. {outcome_summary}",
        actor_id=current_user.id,
    )

    await notification_service.dispatch_alert(
        title=f"Referral {ref.referral_code} Completed",
        message=outcome_summary,
        recipient_phone=ref.patient.contact_number if ref.patient else None,
    )

    event_payload = {
        "referral_id": ref.id,
        "referral_code": ref.referral_code,
        "hospital_id": ref.assigned_hospital_id,
        "phc_id": ref.phc_id,
        "ambulance_id": ref.assigned_ambulance_id,
        "status": "COMPLETED",
    }

    extra_channels = [f"phc/{ref.phc_id}"]
    if ref.assigned_ambulance_id:
        extra_channels.append(f"ambulance/{ref.assigned_ambulance_id}")

    if ref.assigned_hospital_id:
        await ws_manager.publish_event(
            channel=f"hospital/{ref.assigned_hospital_id}",
            event_type="REFERRAL_COMPLETED",
            data=event_payload,
            extra_channels=extra_channels,
        )
    else:
        await ws_manager.publish_event(
            channel="command-center",
            event_type="REFERRAL_COMPLETED",
            data=event_payload,
            extra_channels=extra_channels,
        )

    return {"status": "success", "referral_id": ref.id, "referral_status": "COMPLETED"}


@router.post("/{id}/cancel")
async def cancel_referral(
    id: str,
    reason: Optional[str] = "Cancelled by operator",
    current_user: User = Depends(
        require_roles([UserRole.PHC_DOCTOR, UserRole.COMMAND_CENTER, UserRole.ADMIN])
    ),
    db: Session = Depends(get_db),
):
    ref = db.query(Referral).filter(Referral.id == id).first()
    if not ref:
        raise HTTPException(status_code=404, detail="Referral not found")

    _release_hospital_reservation(db, ref)
    ref.status = ReferralStatus.CANCELLED
    if ref.assigned_ambulance_id:
        amb = db.query(Ambulance).filter(Ambulance.id == ref.assigned_ambulance_id).first()
        if amb:
            amb.is_available = True
            amb.connection_status = "OFFLINE"
    db.commit()

    log_referral_event(
        db=db,
        referral_id=ref.id,
        event_type="REFERRAL_CANCELLED",
        description=f"Referral cancelled: {reason}",
        actor_id=current_user.id,
    )

    extra_channels = [f"phc/{ref.phc_id}"]
    if ref.assigned_hospital_id:
        extra_channels.append(f"hospital/{ref.assigned_hospital_id}")
    if ref.assigned_ambulance_id:
        extra_channels.append(f"ambulance/{ref.assigned_ambulance_id}")

    await ws_manager.publish_event(
        channel="command-center",
        event_type="REFERRAL_CANCELLED",
        data={
            "referral_id": ref.id,
            "referral_code": ref.referral_code,
            "status": "CANCELLED",
            "reason": reason,
        },
        extra_channels=extra_channels,
    )
    return {"status": "cancelled", "referral_id": ref.id}


@router.get("/hospital/{hospital_id}/incoming", response_model=List[ReferralOut])
def get_incoming_referrals(
    hospital_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    if hospital_id == "all":
        if current_user.role not in (UserRole.ADMIN, UserRole.COMMAND_CENTER):
            raise HTTPException(status_code=403, detail="Only Command Center or Admin can inspect all hospital queues")
        return db.query(Referral).order_by(Referral.created_at.desc()).all()

    if (
        current_user.role == UserRole.HOSPITAL_STAFF
        and current_user.associated_entity_id
        and current_user.associated_entity_id != hospital_id
    ):
        raise HTTPException(status_code=403, detail="Cannot view incoming referrals for another hospital")

    return (
        db.query(Referral)
        .filter(Referral.assigned_hospital_id == hospital_id)
        .order_by(Referral.created_at.desc())
        .all()
    )
