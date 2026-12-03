from typing import List, Dict, Any, Optional
from sqlalchemy.orm import Session
from app.models.models import Ambulance, Hospital
from app.services.geo_service import haversine_distance_km, estimate_eta_minutes

class AmbulanceDispatchEngine:
    """
    Ambulance Fleet Matching & Dispatch Engine Algorithm.
    Formulates multi-variable scoring matching patient emergency requirements
    with available ambulance tiers (ALS vs BLS), onboard equipment, and location ETA.
    """

    @staticmethod
    def rank_available_ambulances(
        db: Session,
        phc_lat: float,
        phc_lon: float,
        requires_ventilator: bool = False,
        requires_oxygen: bool = True,
        patient_criticality: str = "CRITICAL"
    ) -> List[Dict[str, Any]]:
        
        available_ambulances = db.query(Ambulance).filter(Ambulance.is_available == True).all()
        candidate_scores = []

        for amb in available_ambulances:
            # 1. Calculate Distance & ETA from PHC
            dist_km = haversine_distance_km(phc_lat, phc_lon, amb.current_latitude, amb.current_longitude)
            eta_minutes = estimate_eta_minutes(dist_km)

            # 2. Equipment & Tier Suitability Score (0 - 100)
            capability_score = 100
            reasons = []

            # Check ventilator requirement
            if requires_ventilator and not amb.has_ventilator:
                capability_score -= 50
                reasons.append("Lacks onboard emergency ventilator")
            
            # Check oxygen requirement
            if requires_oxygen and not amb.has_oxygen_cylinder:
                capability_score -= 40
                reasons.append("Lacks oxygen cylinder")

            # Check ALS vs BLS preference for critical patients
            if patient_criticality == "CRITICAL" and amb.ambulance_type != "ALS":
                capability_score -= 20
                reasons.append("Basic Life Support (ALS preferred for Critical patient)")

            if not reasons:
                reasons.append("Fully equipped for emergency specifications")

            # 3. Combined Dispatch Score formula
            # Score = CapabilityScore - (ETA * 2)
            dispatch_score = max(0, capability_score - (eta_minutes * 2.0))

            candidate_scores.append({
                "ambulance_id": amb.id,
                "vehicle_number": amb.vehicle_number,
                "driver_name": amb.driver_name,
                "driver_phone": amb.driver_phone,
                "ambulance_type": amb.ambulance_type,
                "has_ventilator": amb.has_ventilator,
                "has_oxygen_cylinder": amb.has_oxygen_cylinder,
                "has_cardiac_monitor": amb.has_cardiac_monitor,
                "has_defibrillator": amb.has_defibrillator,
                "current_latitude": amb.current_latitude,
                "current_longitude": amb.current_longitude,
                "distance_km": round(dist_km, 2),
                "eta_minutes": eta_minutes,
                "capability_score": round(capability_score, 1),
                "dispatch_score": round(dispatch_score, 1),
                "match_summary": "; ".join(reasons)
            })

        # Rank candidates descending by dispatch score
        candidate_scores.sort(key=lambda x: x["dispatch_score"], reverse=True)
        return candidate_scores
