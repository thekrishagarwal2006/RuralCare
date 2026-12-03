import asyncio
from datetime import datetime
from typing import Dict, Any, Optional, List, Set
from sqlalchemy.orm import Session
from app.models.models import (
    Referral,
    Hospital,
    Ambulance,
    ReroutingDecision,
    RerouteDecisionEnum,
    ReferralStatus,
    EN_ROUTE_REFERRAL_STATUSES,
)
from app.services.geo_service import haversine_distance_km, get_osrm_route
from app.services.prediction_service import resource_predictor
from app.services.audit_service import log_referral_event
from app.websocket.connection_manager import ws_manager


async def evaluate_rerouting(
    db: Session,
    referral_id: str,
    trigger_resource_event_id: Optional[str] = None,
    current_lat: Optional[float] = None,
    current_lon: Optional[float] = None,
    exclude_hospital_ids: Optional[Set[str]] = None,
    force_new: bool = False,
    force_reroute: bool = False,
) -> Dict[str, Any]:
    referral = db.query(Referral).filter(Referral.id == referral_id).first()
    if not referral or not referral.assigned_hospital_id:
        return {"error": "Referral or assigned hospital not found"}

    reqs = referral.requirements
    curr_hosp = db.query(Hospital).filter(Hospital.id == referral.assigned_hospital_id).first()
    if not curr_hosp or not curr_hosp.resources:
        return {"error": "Assigned hospital or resource record not found"}

    curr_res = curr_hosp.resources

    requires_icu = reqs.requires_icu if reqs else False
    requires_ventilator = reqs.requires_ventilator if reqs else False
    requires_oxygen = reqs.requires_oxygen if reqs else False
    requires_doc = reqs.requires_emergency_physician if reqs else False

    # 1. Determine Latest Valid Ambulance GPS Coordinates
    amb_lat, amb_lon = None, None
    if current_lat is not None and current_lon is not None:
        amb_lat, amb_lon = current_lat, current_lon
    elif referral.assigned_ambulance_id:
        amb = db.query(Ambulance).filter(Ambulance.id == referral.assigned_ambulance_id).first()
        if amb:
            amb_lat, amb_lon = amb.current_latitude, amb.current_longitude

    if amb_lat is None or amb_lon is None:
        amb_lat, amb_lon = referral.phc.latitude, referral.phc.longitude

    # 2. Calculate Current Hospital ETA via OSRM
    curr_osrm = await get_osrm_route(amb_lat, amb_lon, curr_hosp.latitude, curr_hosp.longitude)
    curr_eta = curr_osrm["eta_minutes"]

    # Check if current hospital lost any required resource
    # Note: if this referral holds a reservation at curr_hosp, check effective capacity + reservation or raw capacity
    icu_depleted = requires_icu and (curr_res.icu_total - curr_res.icu_occupied) <= 0
    vent_depleted = requires_ventilator and (curr_res.ventilators_total - curr_res.ventilators_occupied) <= 0
    oxy_depleted = requires_oxygen and not curr_res.oxygen_available
    doc_depleted = requires_doc and (curr_res.emergency_doctors_available or 0) <= 0

    is_current_unsuitable = force_reroute or icu_depleted or vent_depleted or oxy_depleted or doc_depleted
    rec_polyline = curr_osrm.get("polyline", [])
    alternatives_summary: List[dict] = []

    if not is_current_unsuitable:
        decision = RerouteDecisionEnum.CONTINUE
        reason = (
            f"Current destination hospital ({curr_hosp.name}) maintains all required resources. "
            f"ETA: {curr_eta} min."
        )
        rec_hosp = curr_hosp
        rec_eta = curr_eta
    else:
        pred = resource_predictor.predict_resource_availability(
            hospital_id=curr_hosp.id,
            resource_type="ICU" if requires_icu else "General",
            current_available=0,
            arrival_eta_minutes=curr_eta,
        )

        # Exclude hospitals explicitly rejected + current destination
        excluded = set(exclude_hospital_ids or set())
        rejected_rows = (
            db.query(ReroutingDecision)
            .filter(
                ReroutingDecision.referral_id == referral.id,
                ReroutingDecision.approval_status == "REJECTED",
            )
            .all()
        )
        for r in rejected_rows:
            if r.recommended_hospital_id:
                excluded.add(r.recommended_hospital_id)
        excluded.add(curr_hosp.id)

        all_hospitals = (
            db.query(Hospital)
            .filter(Hospital.is_active == True, ~Hospital.id.in_(excluded))
            .all()
        )

        feasible_hospitals = []
        for cand in all_hospitals:
            cand_res = cand.resources
            if not cand_res:
                continue
            c_icu_ok = not requires_icu or cand_res.icu_available > 0
            c_vent_ok = not requires_ventilator or cand_res.ventilators_available > 0
            c_oxy_ok = not requires_oxygen or bool(cand_res.oxygen_available)
            c_doc_ok = not requires_doc or (cand_res.emergency_doctors_available or 0) > 0

            if c_icu_ok and c_vent_ok and c_oxy_ok and c_doc_ok:
                approx_dist = haversine_distance_km(amb_lat, amb_lon, cand.latitude, cand.longitude)
                feasible_hospitals.append((approx_dist, cand))

        # Pre-rank top 5 nearest feasible hospitals before hitting OSRM concurrently
        feasible_hospitals.sort(key=lambda item: item[0])
        top_candidates = [cand for _, cand in feasible_hospitals[:5]]

        candidate_evals = []
        if top_candidates:
            routes = await asyncio.gather(
                *(
                    get_osrm_route(amb_lat, amb_lon, cand.latitude, cand.longitude)
                    for cand in top_candidates
                )
            )
            for cand, cand_osrm in zip(top_candidates, routes):
                res = cand.resources
                # Composite suitability: prioritize lowest ETA, bonus for verified non-demo hospital & doctors
                score_penalty = cand_osrm["eta_minutes"]
                if cand.is_demo:
                    score_penalty += 3
                candidate_evals.append(
                    {
                        "hospital": cand,
                        "distance_km": cand_osrm["distance_km"],
                        "eta": cand_osrm["eta_minutes"],
                        "rank_score": score_penalty,
                        "polyline": cand_osrm.get("polyline", []),
                        "icu_available": res.icu_available if res else 0,
                        "ventilators_available": res.ventilators_available if res else 0,
                        "oxygen_available": bool(res.oxygen_available) if res else False,
                    }
                )
            candidate_evals.sort(key=lambda x: (x["rank_score"], x["eta"]))

        alternatives_summary = [
            {
                "hospital_id": c["hospital"].id,
                "hospital_name": c["hospital"].name,
                "distance_km": c["distance_km"],
                "eta_minutes": c["eta"],
                "icu_available": c["icu_available"],
                "ventilators_available": c["ventilators_available"],
                "oxygen_available": c["oxygen_available"],
                "is_demo": bool(c["hospital"].is_demo),
            }
            for c in candidate_evals[:3]
        ]

        missing_parts = []
        if icu_depleted:
            missing_parts.append("ICU bed")
        if vent_depleted:
            missing_parts.append("ventilator")
        if oxy_depleted:
            missing_parts.append("oxygen")
        if doc_depleted:
            missing_parts.append("emergency physician")
        missing_str = ", ".join(missing_parts) or ("hospital diversion / decline" if force_reroute else "critical resource")

        if (
            not force_reroute
            and pred["is_predicted_available"]
            and pred["expected_available_time_minutes"] <= (curr_eta + 5)
            and not candidate_evals
        ):
            decision = RerouteDecisionEnum.WAIT_AND_STABILIZE
            reason = (
                f"Required {missing_str} at {curr_hosp.name} predicted to free in ~"
                f"{pred['expected_available_time_minutes']} min near arrival ({curr_eta} min). "
                "Stabilize patient in transit."
            )
            rec_hosp = curr_hosp
            rec_eta = curr_eta
        elif candidate_evals:
            best_cand = candidate_evals[0]
            decision = RerouteDecisionEnum.REROUTE
            eta_delta = best_cand["eta"] - curr_eta
            reason = (
                f"{curr_hosp.name} lost {missing_str}. "
                f"Recommended reroute to {best_cand['hospital'].name} "
                f"({best_cand['icu_available']} ICU, {best_cand['ventilators_available']} vents, "
                f"ETA {best_cand['eta']} min [{ '+' if eta_delta >= 0 else '' }{eta_delta} min])."
            )
            rec_hosp = best_cand["hospital"]
            rec_eta = best_cand["eta"]
            rec_polyline = best_cand.get("polyline", [])
        else:
            decision = RerouteDecisionEnum.WAIT_AND_STABILIZE
            reason = (
                f"No alternative hospital with available {missing_str} found nearby. "
                f"Continue to {curr_hosp.name} under emergency stabilization."
            )
            rec_hosp = curr_hosp
            rec_eta = curr_eta

    # Update Referral Status to AT_RISK if critical resource is unmet during active transport
    if is_current_unsuitable and referral.status in EN_ROUTE_REFERRAL_STATUSES and referral.status != ReferralStatus.AT_RISK:
        referral.status = ReferralStatus.AT_RISK
        db.commit()

    # Deduplication: avoid saving & broadcasting identical unresolved alerts repeatedly
    existing_open = None
    if decision != RerouteDecisionEnum.CONTINUE and not force_new:
        existing_open = (
            db.query(ReroutingDecision)
            .filter(
                ReroutingDecision.referral_id == referral.id,
                ReroutingDecision.current_hospital_id == curr_hosp.id,
                ReroutingDecision.recommended_hospital_id == (rec_hosp.id if rec_hosp else None),
                ReroutingDecision.decision == decision,
                ReroutingDecision.approval_status == "PENDING_APPROVAL",
            )
            .order_by(ReroutingDecision.timestamp.desc())
            .first()
        )

    is_duplicate_suppressed = existing_open is not None
    if existing_open:
        reroute_rec = existing_open
        reroute_rec.current_hospital_eta = curr_eta
        reroute_rec.recommended_hospital_eta = rec_eta
        db.commit()
    else:
        reroute_rec = ReroutingDecision(
            referral_id=referral.id,
            trigger_resource_event_id=trigger_resource_event_id,
            current_hospital_id=curr_hosp.id,
            recommended_hospital_id=rec_hosp.id if rec_hosp else None,
            decision=decision,
            reason=reason,
            current_hospital_eta=curr_eta,
            recommended_hospital_eta=rec_eta,
            approval_status="AUTO_RESOLVED" if decision == RerouteDecisionEnum.CONTINUE else "PENDING_APPROVAL",
            hospital_confirmed=False,
        )
        db.add(reroute_rec)
        db.commit()
        db.refresh(reroute_rec)

        log_referral_event(
            db=db,
            referral_id=referral.id,
            event_type="REROUTING_EVALUATED",
            description=f"Decision: {decision.value}. Rationale: {reason}",
        )

    result = {
        "decision_id": reroute_rec.id,
        "referral_id": referral.id,
        "referral_code": referral.referral_code,
        "decision": decision.value,
        "reason": reason,
        "current_hospital_id": curr_hosp.id,
        "current_hospital_name": curr_hosp.name,
        "current_hospital_eta": curr_eta,
        "recommended_hospital_id": rec_hosp.id if rec_hosp else None,
        "recommended_hospital_name": rec_hosp.name if rec_hosp else None,
        "recommended_hospital_eta": rec_eta,
        "alternatives": alternatives_summary,
        "polyline": rec_polyline,
        "status": referral.status.value,
        "approval_status": reroute_rec.approval_status,
        "hospital_confirmed": bool(reroute_rec.hospital_confirmed),
        "deduplicated": is_duplicate_suppressed,
        "timestamp": datetime.utcnow().isoformat(),
    }

    # Publish WebSocket Event only on fresh unresolved non-CONTINUE decisions
    if decision != RerouteDecisionEnum.CONTINUE and not is_duplicate_suppressed:
        extra = []
        if referral.phc_id:
            extra.append(f"phc/{referral.phc_id}")
        if rec_hosp and rec_hosp.id != curr_hosp.id:
            extra.append(f"hospital/{rec_hosp.id}")
        primary_channel = (
            f"ambulance/{referral.assigned_ambulance_id}"
            if referral.assigned_ambulance_id
            else "command-center"
        )
        await ws_manager.publish_event(
            channel=primary_channel,
            event_type="REROUTE_RECOMMENDED",
            data=result,
            extra_channels=extra,
        )

    return result
