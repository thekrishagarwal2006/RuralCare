from datetime import datetime
from typing import Optional
from fastapi import APIRouter, Depends, HTTPException, Body
from sqlalchemy.orm import Session
from app.core.database import get_db
from app.core.security import get_current_user, require_roles
from app.models.models import (
    Referral,
    Hospital,
    ReferralStatus,
    ReroutingDecision,
    User,
    UserRole,
)
from app.schemas.schemas import RerouteEvaluationRequest, RerouteActionRequest
from app.services.rerouting_engine import evaluate_rerouting
from app.services.audit_service import log_referral_event
from app.websocket.connection_manager import ws_manager

router = APIRouter(prefix="/rerouting", tags=["Rerouting Engine"])


def _transfer_hospital_reservation(
    db: Session,
    referral: Referral,
    old_hospital_id: Optional[str],
    new_hosp: Hospital,
):
    """Release reserved resources on old hospital and reserve atomically at receiving hospital."""
    reqs = referral.requirements
    req_icu = bool(reqs and reqs.requires_icu)
    req_vent = bool(reqs and reqs.requires_ventilator)
    req_oxy = bool(reqs and reqs.requires_oxygen)

    new_res = new_hosp.resources
    if not new_res:
        raise HTTPException(status_code=400, detail="Target hospital has no resource inventory")

    if req_icu and new_res.icu_available <= 0:
        raise HTTPException(status_code=409, detail=f"{new_hosp.name} has no ICU beds remaining to reserve")
    if req_vent and new_res.ventilators_available <= 0:
        raise HTTPException(status_code=409, detail=f"{new_hosp.name} has no ventilators remaining to reserve")
    if req_oxy and not new_res.oxygen_available:
        raise HTTPException(status_code=409, detail=f"{new_hosp.name} does not have oxygen support available")

    # Release old reservation cleanly
    if old_hospital_id and old_hospital_id != new_hosp.id:
        old_hosp = db.query(Hospital).filter(Hospital.id == old_hospital_id).first()
        if old_hosp and old_hosp.resources:
            if req_icu and (old_hosp.resources.icu_reserved or 0) > 0:
                old_hosp.resources.icu_reserved -= 1
            if req_vent and (old_hosp.resources.ventilators_reserved or 0) > 0:
                old_hosp.resources.ventilators_reserved -= 1

    # Reserve at new hospital
    if old_hospital_id != new_hosp.id:
        if req_icu:
            new_res.icu_reserved = (new_res.icu_reserved or 0) + 1
        if req_vent:
            new_res.ventilators_reserved = (new_res.ventilators_reserved or 0) + 1


@router.post("/evaluate")
async def evaluate_reroute_endpoint(
    req: RerouteEvaluationRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    result = await evaluate_rerouting(
        db=db,
        referral_id=req.referral_id,
        current_lat=req.current_latitude,
        current_lon=req.current_longitude,
    )
    if "error" in result:
        raise HTTPException(status_code=400, detail=result["error"])
    return result


@router.get("/referral/{referral_id}")
def get_referral_rerouting_history(
    referral_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    decisions = (
        db.query(ReroutingDecision)
        .filter(ReroutingDecision.referral_id == referral_id)
        .order_by(ReroutingDecision.timestamp.desc())
        .all()
    )
    return [
        {
            "id": d.id,
            "referral_id": d.referral_id,
            "current_hospital_id": d.current_hospital_id,
            "recommended_hospital_id": d.recommended_hospital_id,
            "decision": d.decision.value if d.decision else None,
            "reason": d.reason,
            "current_hospital_eta": d.current_hospital_eta,
            "recommended_hospital_eta": d.recommended_hospital_eta,
            "approval_status": d.approval_status,
            "hospital_confirmed": bool(d.hospital_confirmed),
            "approved_by_user_id": d.approved_by_user_id,
            "confirmed_by_hospital_user_id": d.confirmed_by_hospital_user_id,
            "rejection_reason": d.rejection_reason,
            "timestamp": d.timestamp.isoformat() if d.timestamp else None,
        }
        for d in decisions
    ]


@router.post("/{referral_id}/approve")
@router.post("/{referral_id}/accept")
async def accept_reroute(
    referral_id: str,
    target_hospital_id: str,
    hospital_confirmed: bool = False,
    body: Optional[RerouteActionRequest] = Body(default=None),
    current_user: User = Depends(
        require_roles(
            [
                UserRole.AMBULANCE_OPERATOR,
                UserRole.PHC_DOCTOR,
                UserRole.COMMAND_CENTER,
                UserRole.ADMIN,
                UserRole.HOSPITAL_STAFF,
            ]
        )
    ),
    db: Session = Depends(get_db),
):
    ref = db.query(Referral).filter(Referral.id == referral_id).first()
    new_hosp = db.query(Hospital).filter(Hospital.id == target_hospital_id).first()

    if not ref or not new_hosp:
        raise HTTPException(status_code=404, detail="Referral or Hospital not found")

    if current_user.role == UserRole.AMBULANCE_OPERATOR and current_user.associated_entity_id:
        if ref.assigned_ambulance_id and ref.assigned_ambulance_id != current_user.associated_entity_id:
            raise HTTPException(status_code=403, detail="Not assigned to this referral's ambulance")

    old_hosp_id = ref.assigned_hospital_id
    _transfer_hospital_reservation(db, ref, old_hosp_id, new_hosp)

    confirmed = hospital_confirmed or bool(body and body.hospital_confirmed) or (
        current_user.role == UserRole.HOSPITAL_STAFF
        and current_user.associated_entity_id == new_hosp.id
    )

    # Mark pending rerouting decision approved
    pending_dec = (
        db.query(ReroutingDecision)
        .filter(
            ReroutingDecision.referral_id == ref.id,
            ReroutingDecision.approval_status == "PENDING_APPROVAL",
        )
        .order_by(ReroutingDecision.timestamp.desc())
        .first()
    )
    if pending_dec:
        pending_dec.recommended_hospital_id = new_hosp.id
        pending_dec.approval_status = "APPROVED"
        pending_dec.approved_by_user_id = current_user.id
        pending_dec.hospital_confirmed = confirmed
        pending_dec.resolved_at = datetime.utcnow()

    ref.assigned_hospital_id = new_hosp.id
    ref.status = ReferralStatus.REROUTING
    db.commit()

    log_referral_event(
        db=db,
        referral_id=ref.id,
        event_type="REROUTE_ACCEPTED",
        description=(
            f"Authorized approval by {current_user.full_name} ({current_user.role.value}). "
            f"Rerouted to {new_hosp.name}. Hospital confirmed: {confirmed}."
        ),
        actor_id=current_user.id,
    )

    extra_channels = []
    if ref.phc_id:
        extra_channels.append(f"phc/{ref.phc_id}")
    if ref.assigned_ambulance_id:
        extra_channels.append(f"ambulance/{ref.assigned_ambulance_id}")
    if old_hosp_id:
        extra_channels.append(f"hospital/{old_hosp_id}")

    await ws_manager.publish_event(
        channel=f"hospital/{new_hosp.id}",
        event_type="REROUTED_REFERRAL_INCOMING",
        data={
            "referral_id": ref.id,
            "referral_code": ref.referral_code,
            "patient_name": ref.patient.name if ref.patient else "Patient",
            "new_hospital_id": new_hosp.id,
            "new_hospital_name": new_hosp.name,
            "hospital_confirmed": confirmed,
            "status": ref.status.value,
        },
        extra_channels=["command-center"],
    )

    await ws_manager.publish_event(
        channel="command-center",
        event_type="REROUTE_ACCEPTED",
        data={
            "referral_id": ref.id,
            "referral_code": ref.referral_code,
            "old_hospital_id": old_hosp_id,
            "new_hospital_id": new_hosp.id,
            "new_hospital_name": new_hosp.name,
            "hospital_confirmed": confirmed,
            "approved_by": current_user.full_name,
            "status": ref.status.value,
        },
        extra_channels=extra_channels,
    )

    if new_hosp.resources:
        await ws_manager.publish_event(
            channel=f"hospital/{new_hosp.id}",
            event_type="RESOURCE_CHANGED",
            data={
                "hospital_id": new_hosp.id,
                "hospital_name": new_hosp.name,
                "icu_available": new_hosp.resources.icu_available,
                "icu_reserved": new_hosp.resources.icu_reserved,
                "ventilators_available": new_hosp.resources.ventilators_available,
                "oxygen_available": new_hosp.resources.oxygen_available,
            },
            extra_channels=["network"],
        )

    return {
        "status": "success",
        "referral_id": ref.id,
        "new_hospital_id": new_hosp.id,
        "new_hospital_name": new_hosp.name,
        "referral_status": ref.status.value,
        "hospital_confirmed": confirmed,
    }


@router.post("/{referral_id}/hospital-confirm")
async def confirm_reroute_receiving_hospital(
    referral_id: str,
    current_user: User = Depends(
        require_roles([UserRole.HOSPITAL_STAFF, UserRole.COMMAND_CENTER, UserRole.ADMIN])
    ),
    db: Session = Depends(get_db),
):
    ref = db.query(Referral).filter(Referral.id == referral_id).first()
    if not ref or not ref.assigned_hospital_id:
        raise HTTPException(status_code=404, detail="Referral or assigned hospital not found")

    if (
        current_user.role == UserRole.HOSPITAL_STAFF
        and current_user.associated_entity_id
        and current_user.associated_entity_id != ref.assigned_hospital_id
    ):
        raise HTTPException(status_code=403, detail="Only receiving hospital staff may confirm intake")

    latest_dec = (
        db.query(ReroutingDecision)
        .filter(ReroutingDecision.referral_id == ref.id)
        .order_by(ReroutingDecision.timestamp.desc())
        .first()
    )
    if latest_dec:
        latest_dec.hospital_confirmed = True
        latest_dec.confirmed_by_hospital_user_id = current_user.id

    if ref.status == ReferralStatus.REROUTING:
        ref.status = ReferralStatus.IN_TRANSIT
    db.commit()

    hosp = db.query(Hospital).filter(Hospital.id == ref.assigned_hospital_id).first()
    log_referral_event(
        db=db,
        referral_id=ref.id,
        event_type="REROUTE_HOSPITAL_CONFIRMED",
        description=f"Receiving hospital {hosp.name if hosp else ref.assigned_hospital_id} confirmed ER readiness.",
        actor_id=current_user.id,
    )

    extra_channels = []
    if ref.phc_id:
        extra_channels.append(f"phc/{ref.phc_id}")
    if ref.assigned_ambulance_id:
        extra_channels.append(f"ambulance/{ref.assigned_ambulance_id}")

    await ws_manager.publish_event(
        channel=f"hospital/{ref.assigned_hospital_id}",
        event_type="REROUTE_HOSPITAL_CONFIRMED",
        data={
            "referral_id": ref.id,
            "referral_code": ref.referral_code,
            "hospital_id": ref.assigned_hospital_id,
            "hospital_name": hosp.name if hosp else None,
            "status": ref.status.value,
        },
        extra_channels=extra_channels,
    )

    return {
        "status": "success",
        "referral_id": ref.id,
        "hospital_confirmed": True,
        "referral_status": ref.status.value,
    }


@router.post("/{referral_id}/reject")
async def reject_reroute(
    referral_id: str,
    target_hospital_id: Optional[str] = None,
    body: Optional[RerouteActionRequest] = Body(default=None),
    reevaluate_next: bool = True,
    current_user: User = Depends(
        require_roles(
            [
                UserRole.AMBULANCE_OPERATOR,
                UserRole.PHC_DOCTOR,
                UserRole.HOSPITAL_STAFF,
                UserRole.COMMAND_CENTER,
                UserRole.ADMIN,
            ]
        )
    ),
    db: Session = Depends(get_db),
):
    ref = db.query(Referral).filter(Referral.id == referral_id).first()
    if not ref:
        raise HTTPException(status_code=404, detail="Referral not found")

    reason_text = (body.reason if body and body.reason else "Declined by authorized responder")
    pending_dec = (
        db.query(ReroutingDecision)
        .filter(
            ReroutingDecision.referral_id == ref.id,
            ReroutingDecision.approval_status == "PENDING_APPROVAL",
        )
        .order_by(ReroutingDecision.timestamp.desc())
        .first()
    )

    rejected_hosp_id = target_hospital_id or (pending_dec.recommended_hospital_id if pending_dec else None)
    if pending_dec:
        pending_dec.approval_status = "REJECTED"
        pending_dec.rejection_reason = reason_text
        pending_dec.resolved_at = datetime.utcnow()
        db.commit()

    log_referral_event(
        db=db,
        referral_id=ref.id,
        event_type="REROUTE_REJECTED",
        description=f"Rerouting recommendation rejected by {current_user.full_name} ({current_user.role.value}). Reason: {reason_text}",
        actor_id=current_user.id,
    )

    extra_channels = []
    if ref.phc_id:
        extra_channels.append(f"phc/{ref.phc_id}")
    if ref.assigned_ambulance_id:
        extra_channels.append(f"ambulance/{ref.assigned_ambulance_id}")
    if rejected_hosp_id:
        extra_channels.append(f"hospital/{rejected_hosp_id}")

    await ws_manager.publish_event(
        channel="command-center",
        event_type="REROUTE_REJECTED",
        data={
            "referral_id": ref.id,
            "referral_code": ref.referral_code,
            "rejected_hospital_id": rejected_hosp_id,
            "rejected_by": current_user.full_name,
            "reason": reason_text,
        },
        extra_channels=extra_channels,
    )

    next_eval = None
    if reevaluate_next and rejected_hosp_id:
        next_eval = await evaluate_rerouting(
            db=db,
            referral_id=ref.id,
            exclude_hospital_ids={rejected_hosp_id},
            force_new=True,
        )

    return {
        "status": "rejected",
        "referral_id": ref.id,
        "rejected_hospital_id": rejected_hosp_id,
        "next_evaluation": next_eval,
    }
