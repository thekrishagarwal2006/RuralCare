import csv
import io
from typing import Optional
from fastapi import APIRouter, Depends, Response
from sqlalchemy.orm import Session
from app.core.database import get_db
from app.core.security import require_roles
from app.models.models import (
    Hospital,
    Ambulance,
    Referral,
    ReferralStatus,
    PHCCenter,
    ReferralEvent,
    ReroutingDecision,
    UserRole,
    User,
    ACTIVE_REFERRAL_STATUSES,
)
from app.api.ambulances import _serialize_ambulance
from app.services.scoring_engine import compute_hospital_surge_forecast

router = APIRouter(prefix="/command-center", tags=["Command Center"])


@router.get("/overview")
def get_command_center_overview(
    state: Optional[str] = None,
    district: Optional[str] = None,
    city: Optional[str] = None,
    current_user: User = Depends(require_roles([UserRole.COMMAND_CENTER, UserRole.ADMIN])),
    db: Session = Depends(get_db),
):
    hosp_q = db.query(Hospital)
    phc_q = db.query(PHCCenter)
    if state:
        hosp_q = hosp_q.filter(Hospital.state == state)
        phc_q = phc_q.filter(PHCCenter.state == state)
    if district:
        hosp_q = hosp_q.filter(Hospital.district == district)
        phc_q = phc_q.filter(PHCCenter.district == district)
    if city:
        hosp_q = hosp_q.filter(Hospital.city == city)
        phc_q = phc_q.filter(PHCCenter.city == city)

    hospitals = hosp_q.all()
    phcs = phc_q.all()
    ambulances = db.query(Ambulance).all()
    active_referrals = (
        db.query(Referral)
        .filter(Referral.status.in_(ACTIVE_REFERRAL_STATUSES))
        .order_by(Referral.created_at.desc())
        .all()
    )
    recent_events_raw = (
        db.query(ReferralEvent).order_by(ReferralEvent.timestamp.desc()).limit(60).all()
    )
    completed_transfers = (
        db.query(Referral).filter(Referral.status == ReferralStatus.COMPLETED).count()
    )

    actor_ids = {ev.actor_id for ev in recent_events_raw if ev.actor_id}
    users_by_id = (
        {u.id: u for u in db.query(User).filter(User.id.in_(actor_ids)).all()}
        if actor_ids
        else {}
    )
    ref_ids = {ev.referral_id for ev in recent_events_raw if ev.referral_id}
    refs_by_id = (
        {r.id: r.referral_code for r in db.query(Referral).filter(Referral.id.in_(ref_ids)).all()}
        if ref_ids
        else {}
    )
    recent_events = []
    for ev in recent_events_raw:
        actor = users_by_id.get(ev.actor_id) if ev.actor_id else None
        recent_events.append({
            "id": ev.id,
            "referral_id": ev.referral_id,
            "referral_code": refs_by_id.get(ev.referral_id),
            "event_type": ev.event_type,
            "description": ev.description,
            "actor_id": ev.actor_id,
            "actor_name": actor.full_name if actor else "System Engine",
            "actor_role": actor.role.value if actor else "SYSTEM",
            "timestamp": ev.timestamp,
        })

    total_icu_total = sum(h.resources.icu_total for h in hospitals if h.resources)
    total_icu_avail = sum(h.resources.icu_available for h in hospitals if h.resources)
    total_vent_total = sum(h.resources.ventilators_total for h in hospitals if h.resources)
    total_vent_avail = sum(h.resources.ventilators_available for h in hospitals if h.resources)

    surge_map = compute_hospital_surge_forecast(hospitals, active_referrals)
    surge_alerts = sorted(
        [s for s in surge_map.values() if s["surge_risk"] in ("CRITICAL", "WATCH")],
        key=lambda x: (0 if x["surge_risk"] == "CRITICAL" else 1, -x["inbound_icu_referrals"]),
    )

    return {
        "hospitals_count": len(hospitals),
        "phcs_count": len(phcs),
        "ambulances_count": len(ambulances),
        "active_referrals_count": len(active_referrals),
        "metrics": {
            "total_icu_total": total_icu_total,
            "total_icu_available": total_icu_avail,
            "total_ventilators_total": total_vent_total,
            "total_ventilators_available": total_vent_avail,
            "completed_transfers": completed_transfers,
        },
        "surge_alerts": surge_alerts,
        "hospitals": hospitals,
        "phcs": phcs,
        "ambulances": [_serialize_ambulance(a) for a in ambulances],
        "active_referrals": active_referrals,
        "recent_events": recent_events,
    }


def _compute_analytics_summary(db: Session):
    all_refs = db.query(Referral).all()
    hospitals = db.query(Hospital).all()
    reroutes = db.query(ReroutingDecision).count()

    total = len(all_refs)
    completed = [r for r in all_refs if r.status == ReferralStatus.COMPLETED]
    cancelled = [r for r in all_refs if r.status == ReferralStatus.CANCELLED]
    active = [r for r in all_refs if r.status in ACTIVE_REFERRAL_STATUSES]

    closed_count = len(completed) + len(cancelled)
    success_rate_pct = round((len(completed) / closed_count) * 100.0, 1) if closed_count > 0 else 100.0

    durations = []
    ratings = []
    emergency_breakdown = {}
    hosp_ref_counts = {}

    for r in all_refs:
        etype = r.emergency_type or "General"
        emergency_breakdown[etype] = emergency_breakdown.get(etype, 0) + 1
        if r.assigned_hospital_id:
            hosp_ref_counts[r.assigned_hospital_id] = hosp_ref_counts.get(r.assigned_hospital_id, 0) + 1
        if r.status == ReferralStatus.COMPLETED:
            end_ts = r.completed_at or r.updated_at
            if end_ts and r.created_at:
                mins = max(1.0, (end_ts - r.created_at).total_seconds() / 60.0)
                durations.append(mins)
            if r.feedback_rating:
                ratings.append(r.feedback_rating)

    avg_completion_min = round(sum(durations) / len(durations), 1) if durations else 0.0
    avg_rating = round(sum(ratings) / len(ratings), 2) if ratings else None

    hosp_util = []
    for h in hospitals:
        if not h.resources:
            continue
        icu_tot = h.resources.icu_total or 0
        icu_occ = (h.resources.icu_occupied or 0) + (h.resources.icu_reserved or 0)
        icu_pct = round((icu_occ / icu_tot) * 100.0, 1) if icu_tot > 0 else 0.0
        hosp_util.append({
            "hospital_id": h.id,
            "hospital_name": h.name,
            "city": h.city,
            "icu_total": icu_tot,
            "icu_available": h.resources.icu_available,
            "icu_utilization_pct": icu_pct,
            "referrals_handled": hosp_ref_counts.get(h.id, 0),
        })
    hosp_util.sort(key=lambda x: (-x["referrals_handled"], -x["icu_utilization_pct"]))

    return {
        "total_referrals": total,
        "completed_referrals": len(completed),
        "active_referrals": len(active),
        "cancelled_referrals": len(cancelled),
        "reroute_decisions_count": reroutes,
        "success_rate_pct": success_rate_pct,
        "avg_completion_minutes": avg_completion_min,
        "avg_feedback_rating": avg_rating,
        "emergency_breakdown": emergency_breakdown,
        "top_hospitals": hosp_util[:10],
    }


@router.get("/analytics")
def get_command_center_analytics(
    current_user: User = Depends(require_roles([UserRole.COMMAND_CENTER, UserRole.ADMIN])),
    db: Session = Depends(get_db),
):
    return _compute_analytics_summary(db)


@router.get("/analytics/export-csv")
def export_command_center_analytics_csv(
    current_user: User = Depends(require_roles([UserRole.COMMAND_CENTER, UserRole.ADMIN])),
    db: Session = Depends(get_db),
):
    summary = _compute_analytics_summary(db)
    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow(["Metric", "Value"])
    writer.writerow(["Total Referrals", summary["total_referrals"]])
    writer.writerow(["Completed Referrals", summary["completed_referrals"]])
    writer.writerow(["Active Referrals", summary["active_referrals"]])
    writer.writerow(["Cancelled Referrals", summary["cancelled_referrals"]])
    writer.writerow(["Rerouting Decisions", summary["reroute_decisions_count"]])
    writer.writerow(["Success Rate (%)", summary["success_rate_pct"]])
    writer.writerow(["Avg Completion Time (min)", summary["avg_completion_minutes"]])
    writer.writerow(["Avg Feedback Rating (1-5)", summary["avg_feedback_rating"] or "N/A"])
    writer.writerow([])
    writer.writerow(["Hospital", "City", "ICU Total", "ICU Available", "ICU Utilization (%)", "Referrals Handled"])
    for h in summary["top_hospitals"]:
        writer.writerow([
            h["hospital_name"],
            h["city"],
            h["icu_total"],
            h["icu_available"],
            h["icu_utilization_pct"],
            h["referrals_handled"],
        ])

    return Response(
        content=buf.getvalue(),
        media_type="text/csv",
        headers={"Content-Disposition": 'attachment; filename="ruralcare-analytics-report.csv"'},
    )
