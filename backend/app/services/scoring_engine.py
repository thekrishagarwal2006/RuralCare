from typing import List, Dict, Any, Optional, Sequence
from app.models.models import Hospital, HospitalResource, ReferralRequirement, Referral
from app.services.geo_service import haversine_distance_km, estimate_eta_minutes
from app.services.prediction_service import resource_predictor


def compute_hospital_surge_forecast(
    hospitals: Sequence[Hospital],
    active_referrals: Sequence[Referral],
) -> Dict[str, Dict[str, Any]]:
    """Compute real-time inbound ICU/ventilator demand and surge risk per hospital."""
    inbound_icu: Dict[str, int] = {}
    inbound_vent: Dict[str, int] = {}
    inbound_total: Dict[str, int] = {}

    for ref in active_referrals:
        hid = ref.assigned_hospital_id
        if not hid:
            continue
        inbound_total[hid] = inbound_total.get(hid, 0) + 1
        reqs = ref.requirements
        if reqs and reqs.requires_icu:
            inbound_icu[hid] = inbound_icu.get(hid, 0) + 1
        if reqs and reqs.requires_ventilator:
            inbound_vent[hid] = inbound_vent.get(hid, 0) + 1

    forecasts: Dict[str, Dict[str, Any]] = {}
    for hosp in hospitals:
        res = hosp.resources
        if not res:
            continue
        in_icu = inbound_icu.get(hosp.id, 0)
        in_vent = inbound_vent.get(hosp.id, 0)
        in_all = inbound_total.get(hosp.id, 0)
        icu_avail = max(0, int(res.icu_available))
        vent_avail = max(0, int(res.ventilators_available))
        projected_icu = max(0, icu_avail - in_icu)

        if (icu_avail <= 0 and in_icu > 0) or (in_icu > icu_avail):
            risk = "CRITICAL"
            msg = f"ICU overload risk: {in_icu} inbound ICU cases vs {icu_avail} beds available."
        elif in_icu > 0 and projected_icu <= 1:
            risk = "WATCH"
            msg = f"High ICU pressure: {in_icu} inbound ICU cases will leave {projected_icu} bed(s)."
        elif icu_avail == 0:
            risk = "WATCH"
            msg = "0 ICU beds currently available."
        else:
            risk = "NORMAL"
            msg = f"Stable capacity ({icu_avail} ICU available, {in_icu} inbound)."

        forecasts[hosp.id] = {
            "hospital_id": hosp.id,
            "hospital_name": hosp.name,
            "icu_available": icu_avail,
            "icu_total": res.icu_total,
            "ventilators_available": vent_avail,
            "inbound_active_referrals": in_all,
            "inbound_icu_referrals": in_icu,
            "inbound_vent_referrals": in_vent,
            "projected_icu_after_inbound": projected_icu,
            "surge_risk": risk,
            "forecast_message": msg,
        }
    return forecasts


def calculate_hospital_score(
    hospital: Hospital,
    requirements: Optional[ReferralRequirement],
    phc_lat: float,
    phc_lon: float,
    inbound_icu_count: int = 0,
) -> Dict[str, Any]:
    """Calculates explainable multi-criteria decision-support score for a candidate hospital."""
    res: HospitalResource = hospital.resources

    requires_icu = requirements.requires_icu if requirements else False
    requires_ventilator = requirements.requires_ventilator if requirements else False
    requires_oxygen = requirements.requires_oxygen if requirements else False

    # Distance & ETA
    distance_km = haversine_distance_km(phc_lat, phc_lon, hospital.latitude, hospital.longitude)
    eta_minutes = max(12, int(distance_km * 0.35))

    # 1. Capability Match Check
    capability_match = True
    missing_capabilities = []

    if requires_icu and res.icu_available <= 0:
        capability_match = False
        missing_capabilities.append("ICU Bed")

    if requires_ventilator and res.ventilators_available <= 0:
        capability_match = False
        missing_capabilities.append("Ventilator")

    if requires_oxygen and not res.oxygen_available:
        capability_match = False
        missing_capabilities.append("Oxygen Support")

    # 2. Predicted Resource Availability
    pred_info = resource_predictor.predict_resource_availability(
        hospital_id=hospital.id,
        resource_type="ICU" if requires_icu else "General",
        current_available=res.icu_available if requires_icu else res.general_beds_available,
        arrival_eta_minutes=eta_minutes
    )

    # 3. Hospital Load & Surge Risk
    total_beds = res.icu_total + res.general_beds_total
    occupied_beds = res.icu_occupied + res.general_beds_occupied
    load_ratio = occupied_beds / total_beds if total_beds > 0 else 1.0
    projected_icu = max(0, int(res.icu_available) - inbound_icu_count)

    if (res.icu_available <= 0 and inbound_icu_count > 0) or (inbound_icu_count > res.icu_available):
        surge_risk = "CRITICAL"
    elif (inbound_icu_count > 0 and projected_icu <= 1) or res.icu_available == 0:
        surge_risk = "WATCH"
    else:
        surge_risk = "NORMAL"

    # 4. Explainable Multi-Factor Decision Scoring Breakdown (100-pt scale)
    # - ETA Score (0..40)
    eta_score = round(max(4.0, 40.0 - max(0, eta_minutes - 10) * 0.7), 1)
    # - Capacity & Capability Score (0..35)
    if capability_match:
        headroom = min(10.0, projected_icu * 1.5)
        capacity_score = round(min(35.0, 25.0 + headroom), 1)
    elif pred_info["is_predicted_available"]:
        capacity_score = 16.0
    else:
        capacity_score = 4.0
    # - Tier & Specialist Readiness Score (0..15)
    tier_bonus = 7.0 if "Tertiary" in (hospital.tier or "") else 3.5
    doc_bonus = min(8.0, (res.emergency_doctors_available or 0) * 1.5)
    tier_specialist_score = round(min(15.0, tier_bonus + doc_bonus), 1)
    # - Load Stability Score (0..10)
    surge_penalty = 3.0 if surge_risk == "CRITICAL" else (1.5 if surge_risk == "WATCH" else 0.0)
    load_stability_score = round(max(1.0, (1.0 - load_ratio) * 10.0 - surge_penalty), 1)

    final_score = max(10.0, min(99.0, round(eta_score + capacity_score + tier_specialist_score + load_stability_score, 1)))

    if capability_match:
        reason = f"Full capability match. {res.icu_available} ICU beds available ({inbound_icu_count} inbound), ETA {eta_minutes} min."
    elif pred_info["is_predicted_available"]:
        reason = f"Current resource tight, but predicted release in ~{pred_info['expected_available_time_minutes']} min near ETA."
    else:
        reason = f"Critical resource unmet ({', '.join(missing_capabilities)} unavailable)."

    return {
        "hospital": hospital,
        "hospital_id": hospital.id,
        "hospital_name": hospital.name,
        "distance_km": distance_km,
        "eta_minutes": eta_minutes,
        "capability_match": capability_match,
        "missing_capabilities": missing_capabilities,
        "icu_available": res.icu_available,
        "ventilators_available": res.ventilators_available,
        "oxygen_available": res.oxygen_available,
        "score": final_score,
        "recommendation_reason": reason,
        "score_breakdown": {
            "eta_score": eta_score,
            "capacity_score": capacity_score,
            "tier_specialist_score": tier_specialist_score,
            "load_stability_score": load_stability_score,
        },
        "surge_risk": surge_risk,
        "inbound_icu_count": inbound_icu_count,
        "projected_icu_after_inbound": projected_icu,
        "prediction": pred_info,
    }
