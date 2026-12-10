from typing import List, Optional
from datetime import datetime
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session
from app.core.database import get_db
from app.core.security import get_current_user, require_roles
from app.models.models import (
    Hospital,
    HospitalResource,
    HospitalResourceEvent,
    Referral,
    ReferralEvent,
    ReferralStatus,
    User,
    UserRole,
    ACTIVE_REFERRAL_STATUSES,
    EN_ROUTE_REFERRAL_STATUSES,
)
from app.schemas.schemas import HospitalOut, HospitalResourceOut, ResourceUpdate
from app.websocket.connection_manager import ws_manager
from app.services.rerouting_engine import evaluate_rerouting
from app.services.audit_service import log_referral_event
from app.services.scoring_engine import compute_hospital_surge_forecast

router = APIRouter(prefix="/hospitals", tags=["Hospitals"])


@router.get("", response_model=List[HospitalOut])
def get_hospitals(
    include_demo: bool = True,
    state: Optional[str] = None,
    district: Optional[str] = None,
    city: Optional[str] = None,
    db: Session = Depends(get_db),
):
    query = db.query(Hospital).filter(Hospital.is_active == True)
    if not include_demo:
        query = query.filter(Hospital.is_demo == False)
    if state:
        query = query.filter(Hospital.state == state)
    if district:
        query = query.filter(Hospital.district == district)
    if city:
        query = query.filter(Hospital.city == city)
    return query.all()


@router.get("/locations/hierarchy")
def get_india_location_hierarchy(db: Session = Depends(get_db)):
    """Returns active States -> Districts -> Cities tree across India, highlighting Pune focus."""
    hospitals = db.query(Hospital).filter(Hospital.is_active == True).all()
    hierarchy: dict = {}
    for h in hospitals:
        st = h.state or "Maharashtra"
        dist = h.district or "Pune"
        ct = h.city or dist
        hierarchy.setdefault(st, {}).setdefault(dist, set()).add(ct)

    formatted = {
        st: {dist: sorted(list(cities)) for dist, cities in dists.items()}
        for st, dists in sorted(hierarchy.items())
    }
    return {
        "default_state": "Maharashtra",
        "default_district": "Pune",
        "hierarchy": formatted,
    }


@router.get("/{id}", response_model=HospitalOut)
def get_hospital(id: str, db: Session = Depends(get_db)):
    hosp = db.query(Hospital).filter(Hospital.id == id).first()
    if not hosp:
        raise HTTPException(status_code=404, detail="Hospital not found")
    return hosp


@router.get("/{id}/stats")
def get_hospital_accountability_stats(id: str, db: Session = Depends(get_db)):
    """Return referral accountability counters (accepted, rejected/declined, completed, active) and recent decisions."""
    hosp = db.query(Hospital).filter(Hospital.id == id).first()
    if not hosp:
        raise HTTPException(status_code=404, detail="Hospital not found")

    assigned_refs = db.query(Referral).filter(Referral.assigned_hospital_id == id).all()
    completed_count = sum(1 for r in assigned_refs if r.status == ReferralStatus.COMPLETED)
    active_count = sum(1 for r in assigned_refs if r.status in ACTIVE_REFERRAL_STATUSES)

    hosp_name_lower = (hosp.name or "").strip().lower()
    events = (
        db.query(ReferralEvent)
        .filter(
            ReferralEvent.event_type.in_(
                ["HOSPITAL_ACCEPTED", "HOSPITAL_CONFIRMED", "HOSPITAL_REJECTED", "REFERRAL_COMPLETED"]
            )
        )
        .order_by(ReferralEvent.timestamp.desc())
        .limit(200)
        .all()
    )
    assigned_ref_ids = {r.id for r in assigned_refs}
    matched_events = []
    rejected_count = 0
    accepted_events_count = 0
    for ev in events:
        desc_lower = (ev.description or "").lower()
        is_this_hosp = (hosp_name_lower and hosp_name_lower in desc_lower) or (ev.referral_id in assigned_ref_ids)
        if not is_this_hosp:
            continue
        if ev.event_type == "HOSPITAL_REJECTED":
            rejected_count += 1
        elif ev.event_type in ("HOSPITAL_ACCEPTED", "HOSPITAL_CONFIRMED"):
            accepted_events_count += 1
        matched_events.append({
            "id": ev.id,
            "referral_id": ev.referral_id,
            "event_type": ev.event_type,
            "description": ev.description,
            "timestamp": ev.timestamp,
        })

    accepted_count = max(accepted_events_count, completed_count + active_count)
    active_for_hosp = [r for r in assigned_refs if r.status in ACTIVE_REFERRAL_STATUSES]
    surge_map = compute_hospital_surge_forecast([hosp], active_for_hosp)
    return {
        "hospital_id": hosp.id,
        "hospital_name": hosp.name,
        "accepted_count": accepted_count,
        "rejected_count": rejected_count,
        "completed_count": completed_count,
        "active_count": active_count,
        "recent_decisions": matched_events[:12],
        "surge_forecast": surge_map.get(hosp.id),
    }


@router.get("/{id}/resources", response_model=HospitalResourceOut)
def get_hospital_resources(id: str, db: Session = Depends(get_db)):
    hosp = db.query(Hospital).filter(Hospital.id == id).first()
    if not hosp or not hosp.resources:
        raise HTTPException(status_code=404, detail="Hospital resources not found")
    return hosp.resources


@router.put("/{id}/resources", response_model=HospitalResourceOut)
async def update_hospital_resources(
    id: str,
    update: ResourceUpdate,
    current_user: User = Depends(
        require_roles([UserRole.HOSPITAL_STAFF, UserRole.ADMIN, UserRole.COMMAND_CENTER])
    ),
    db: Session = Depends(get_db),
):
    if (
        current_user.role == UserRole.HOSPITAL_STAFF
        and current_user.associated_entity_id
        and current_user.associated_entity_id != id
    ):
        raise HTTPException(
            status_code=403,
            detail="Hospital staff may only modify their own assigned hospital's resources",
        )

    hosp = db.query(Hospital).filter(Hospital.id == id).first()
    if not hosp or not hosp.resources:
        raise HTTPException(status_code=404, detail="Hospital resources not found")

    res = hosp.resources
    changes = []

    def _validate_range(val: int, maximum: int, field_name: str):
        if val < 0:
            raise HTTPException(status_code=422, detail=f"{field_name} cannot be negative")
        if val > maximum:
            raise HTTPException(
                status_code=422,
                detail=f"{field_name} ({val}) exceeds total capacity ({maximum})",
            )

    last_event_id: Optional[str] = None

    # ICU Bed update
    if update.icu_occupied is not None and update.icu_occupied != res.icu_occupied:
        _validate_range(update.icu_occupied, res.icu_total, "icu_occupied")
        prev_val = res.icu_occupied
        res.icu_occupied = update.icu_occupied
        # Keep reserved within remaining non-occupied capacity
        res.icu_reserved = min(res.icu_reserved or 0, max(0, res.icu_total - res.icu_occupied))
        event = HospitalResourceEvent(
            hospital_id=id,
            resource_name="icu_occupied",
            previous_value=prev_val,
            new_value=res.icu_occupied,
            updated_by_user_id=current_user.id,
        )
        db.add(event)
        db.flush()
        last_event_id = event.id
        changes.append(("ICU Occupied", prev_val, res.icu_occupied, res.icu_available))

    # General Bed update
    if update.general_beds_occupied is not None and update.general_beds_occupied != res.general_beds_occupied:
        _validate_range(update.general_beds_occupied, res.general_beds_total, "general_beds_occupied")
        prev_val = res.general_beds_occupied
        res.general_beds_occupied = update.general_beds_occupied
        event = HospitalResourceEvent(
            hospital_id=id,
            resource_name="general_beds_occupied",
            previous_value=prev_val,
            new_value=res.general_beds_occupied,
            updated_by_user_id=current_user.id,
        )
        db.add(event)
        db.flush()
        last_event_id = event.id
        changes.append(("General Beds", prev_val, res.general_beds_occupied, res.general_beds_available))

    # Ventilator update
    if update.ventilators_occupied is not None and update.ventilators_occupied != res.ventilators_occupied:
        _validate_range(update.ventilators_occupied, res.ventilators_total, "ventilators_occupied")
        prev_val = res.ventilators_occupied
        res.ventilators_occupied = update.ventilators_occupied
        res.ventilators_reserved = min(
            res.ventilators_reserved or 0, max(0, res.ventilators_total - res.ventilators_occupied)
        )
        event = HospitalResourceEvent(
            hospital_id=id,
            resource_name="ventilators_occupied",
            previous_value=prev_val,
            new_value=res.ventilators_occupied,
            updated_by_user_id=current_user.id,
        )
        db.add(event)
        db.flush()
        last_event_id = event.id
        changes.append(("Ventilators", prev_val, res.ventilators_occupied, res.ventilators_available))

    # Oxygen update
    if update.oxygen_available is not None and update.oxygen_available != res.oxygen_available:
        prev_val = 1 if res.oxygen_available else 0
        res.oxygen_available = update.oxygen_available
        event = HospitalResourceEvent(
            hospital_id=id,
            resource_name="oxygen_available",
            previous_value=prev_val,
            new_value=1 if res.oxygen_available else 0,
            updated_by_user_id=current_user.id,
        )
        db.add(event)
        db.flush()
        last_event_id = event.id
        changes.append(("Oxygen Availability", prev_val, 1 if res.oxygen_available else 0, 1 if res.oxygen_available else 0))

    # Blood units update
    if update.blood_units_available is not None and update.blood_units_available != res.blood_units_available:
        if update.blood_units_available < 0:
            raise HTTPException(status_code=422, detail="blood_units_available cannot be negative")
        prev_val = res.blood_units_available
        res.blood_units_available = update.blood_units_available
        event = HospitalResourceEvent(
            hospital_id=id,
            resource_name="blood_units_available",
            previous_value=prev_val,
            new_value=res.blood_units_available,
            updated_by_user_id=current_user.id,
        )
        db.add(event)
        db.flush()
        last_event_id = event.id
        changes.append(("Blood Units", prev_val, res.blood_units_available, res.blood_units_available))

    # Emergency Doctors update
    if update.emergency_doctors_available is not None and update.emergency_doctors_available != res.emergency_doctors_available:
        if update.emergency_doctors_available < 0:
            raise HTTPException(status_code=422, detail="emergency_doctors_available cannot be negative")
        prev_val = res.emergency_doctors_available
        res.emergency_doctors_available = update.emergency_doctors_available
        event = HospitalResourceEvent(
            hospital_id=id,
            resource_name="emergency_doctors_available",
            previous_value=prev_val,
            new_value=res.emergency_doctors_available,
            updated_by_user_id=current_user.id,
        )
        db.add(event)
        db.flush()
        last_event_id = event.id
        changes.append(("Emergency Doctors", prev_val, res.emergency_doctors_available, res.emergency_doctors_available))

    # Specialists update
    if update.specialists_available is not None and update.specialists_available != res.specialists_available:
        if update.specialists_available < 0:
            raise HTTPException(status_code=422, detail="specialists_available cannot be negative")
        prev_val = res.specialists_available
        res.specialists_available = update.specialists_available
        event = HospitalResourceEvent(
            hospital_id=id,
            resource_name="specialists_available",
            previous_value=prev_val,
            new_value=res.specialists_available,
            updated_by_user_id=current_user.id,
        )
        db.add(event)
        db.flush()
        last_event_id = event.id
        changes.append(("Specialists", prev_val, res.specialists_available, res.specialists_available))

    res.last_updated = datetime.utcnow()
    db.commit()
    db.refresh(res)

    # Publish Real-time WebSocket Event to hospital + public network + command-center
    await ws_manager.publish_event(
        channel=f"hospital/{id}",
        event_type="RESOURCE_CHANGED",
        data={
            "hospital_id": id,
            "hospital_name": hosp.name,
            "icu_available": res.icu_available,
            "icu_occupied": res.icu_occupied,
            "icu_reserved": res.icu_reserved,
            "icu_total": res.icu_total,
            "general_beds_available": res.general_beds_available,
            "ventilators_available": res.ventilators_available,
            "ventilators_reserved": res.ventilators_reserved,
            "oxygen_available": res.oxygen_available,
            "emergency_doctors_available": res.emergency_doctors_available,
            "specialists_available": res.specialists_available,
            "blood_units_available": res.blood_units_available,
            "is_demo": bool(hosp.is_demo),
            "changes": changes,
        },
        extra_channels=["network"],
    )

    # Check active referrals assigned to this hospital affected by depletion
    active_referrals = (
        db.query(Referral)
        .filter(
            Referral.assigned_hospital_id == id,
            Referral.status.in_(EN_ROUTE_REFERRAL_STATUSES),
        )
        .all()
    )

    for ref in active_referrals:
        reqs = ref.requirements
        depleted = False
        missing_name = ""

        # A hospital is considered depleted for an incoming patient if non-occupied capacity drops to 0
        # or if newly added occupancy wiped out unreserved buffer and available capacity.
        if reqs and reqs.requires_icu and (res.icu_total - res.icu_occupied) <= 0:
            depleted = True
            missing_name = "ICU Bed"
        elif reqs and reqs.requires_ventilator and (res.ventilators_total - res.ventilators_occupied) <= 0:
            depleted = True
            missing_name = "Ventilator"
        elif reqs and reqs.requires_oxygen and not res.oxygen_available:
            depleted = True
            missing_name = "Oxygen Support"
        elif reqs and reqs.requires_emergency_physician and (res.emergency_doctors_available or 0) <= 0:
            depleted = True
            missing_name = "Emergency Physician"

        if depleted:
            was_already_at_risk = ref.status == ReferralStatus.AT_RISK
            if not was_already_at_risk:
                ref.status = ReferralStatus.AT_RISK
                db.commit()

                log_referral_event(
                    db=db,
                    referral_id=ref.id,
                    event_type="DESTINATION_RESOURCE_RISK",
                    description=f"Destination Hospital {hosp.name} resource ({missing_name}) depleted during transit.",
                    actor_id=current_user.id,
                )

                risk_payload = {
                    "referral_id": ref.id,
                    "referral_code": ref.referral_code,
                    "hospital_id": id,
                    "hospital_name": hosp.name,
                    "missing_resource": missing_name,
                    "status": "AT_RISK",
                }
                extra_risk_channels = []
                if ref.phc_id:
                    extra_risk_channels.append(f"phc/{ref.phc_id}")
                if ref.assigned_ambulance_id:
                    extra_risk_channels.append(f"ambulance/{ref.assigned_ambulance_id}")
                await ws_manager.publish_event(
                    channel="command-center",
                    event_type="DESTINATION_RESOURCE_RISK",
                    data=risk_payload,
                    extra_channels=extra_risk_channels,
                )

            # Evaluate rerouting (automatically deduped inside evaluate_rerouting)
            await evaluate_rerouting(
                db=db,
                referral_id=ref.id,
                trigger_resource_event_id=last_event_id,
            )

    return res
