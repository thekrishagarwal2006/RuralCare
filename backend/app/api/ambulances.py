import asyncio
from typing import List, Optional
from datetime import datetime, timedelta
from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.orm import Session
from app.core.database import get_db
from app.core.security import get_current_user, require_roles
from app.models.models import (
    Ambulance,
    AmbulanceLocation,
    Referral,
    ReferralStatus,
    Hospital,
    User,
    UserRole,
    ACTIVE_REFERRAL_STATUSES,
    EN_ROUTE_REFERRAL_STATUSES,
)
from app.schemas.schemas import AmbulanceOut, LocationUpdate, BatchLocationUpdate
from app.websocket.connection_manager import ws_manager
from app.services.rerouting_engine import evaluate_rerouting
from app.services.geo_service import get_osrm_route, haversine_distance_km
from app.services.audit_service import log_referral_event
from app.services.ambulance_dispatch import AmbulanceDispatchEngine

router = APIRouter(prefix="/ambulances", tags=["Ambulances"])

STALE_AFTER_SECONDS = 15
LOST_AFTER_SECONDS = 45


def _effective_connection_status(amb: Ambulance) -> str:
    status_val = amb.connection_status or "OFFLINE"
    if status_val in ("OFFLINE", "PAUSED"):
        return status_val
    if amb.last_location_at:
        age_sec = (datetime.utcnow() - amb.last_location_at).total_seconds()
        if age_sec > LOST_AFTER_SECONDS:
            return "CONNECTION_LOST"
        if age_sec > STALE_AFTER_SECONDS:
            return "STALE"
    return status_val


def _build_ambulance_trip_counts(db: Session) -> dict:
    counts: dict = {}
    refs = (
        db.query(Referral.assigned_ambulance_id, Referral.status)
        .filter(Referral.assigned_ambulance_id.isnot(None))
        .all()
    )
    for amb_id, status_val in refs:
        entry = counts.setdefault(amb_id, {"completed": 0, "active": 0, "total": 0})
        entry["total"] += 1
        if status_val == ReferralStatus.COMPLETED:
            entry["completed"] += 1
        elif status_val in ACTIVE_REFERRAL_STATUSES:
            entry["active"] += 1
    return counts


def _serialize_ambulance(amb: Ambulance, trip_counts: Optional[dict] = None) -> dict:
    tc = (trip_counts or {}).get(amb.id, {})
    return {
        "id": amb.id,
        "vehicle_number": amb.vehicle_number,
        "driver_name": amb.driver_name,
        "driver_phone": amb.driver_phone,
        "ambulance_type": amb.ambulance_type or "ALS",
        "has_ventilator": bool(amb.has_ventilator),
        "has_oxygen_cylinder": bool(amb.has_oxygen_cylinder),
        "has_cardiac_monitor": bool(amb.has_cardiac_monitor),
        "has_defibrillator": bool(amb.has_defibrillator),
        "home_hospital_id": amb.home_hospital_id,
        "current_latitude": amb.current_latitude,
        "current_longitude": amb.current_longitude,
        "last_speed": amb.last_speed or 0.0,
        "last_heading": amb.last_heading or 0.0,
        "last_accuracy": amb.last_accuracy,
        "last_location_at": amb.last_location_at,
        "connection_status": _effective_connection_status(amb),
        "is_available": bool(amb.is_available),
        "completed_trips_count": tc.get("completed", 0),
        "active_trips_count": tc.get("active", 0),
        "total_trips_count": tc.get("total", 0),
    }


def _authorize_ambulance_operator(user: User, ambulance_id: str):
    if user.role in (UserRole.COMMAND_CENTER, UserRole.ADMIN):
        return
    if user.role == UserRole.AMBULANCE_OPERATOR:
        if user.associated_entity_id and user.associated_entity_id != ambulance_id:
            raise HTTPException(
                status_code=403,
                detail="Ambulance operators may only update their own assigned ambulance",
            )
        return
    raise HTTPException(status_code=403, detail="Role not authorized to update ambulance state")


@router.get("", response_model=List[AmbulanceOut])
def get_ambulances(db: Session = Depends(get_db)):
    ambulances = db.query(Ambulance).all()
    trip_counts = _build_ambulance_trip_counts(db)
    return [_serialize_ambulance(a, trip_counts) for a in ambulances]


@router.get("/dispatch/recommendations")
def get_dispatch_recommendations(
    phc_lat: float = Query(..., ge=-90.0, le=90.0),
    phc_lon: float = Query(..., ge=-180.0, le=180.0),
    requires_ventilator: bool = False,
    requires_oxygen: bool = True,
    priority: str = "CRITICAL",
    db: Session = Depends(get_db),
):
    return AmbulanceDispatchEngine.rank_available_ambulances(
        db=db,
        phc_lat=phc_lat,
        phc_lon=phc_lon,
        requires_ventilator=requires_ventilator,
        requires_oxygen=requires_oxygen,
        patient_criticality=priority,
    )


@router.get("/{id}", response_model=AmbulanceOut)
def get_ambulance(id: str, db: Session = Depends(get_db)):
    amb = db.query(Ambulance).filter(Ambulance.id == id).first()
    if not amb:
        raise HTTPException(status_code=404, detail="Ambulance not found")
    trip_counts = _build_ambulance_trip_counts(db)
    return _serialize_ambulance(amb, trip_counts)


@router.get("/{id}/locations")
def get_ambulance_locations(
    id: str,
    limit: int = Query(default=200, ge=1, le=1000),
    since: Optional[datetime] = None,
    db: Session = Depends(get_db),
):
    amb = db.query(Ambulance).filter(Ambulance.id == id).first()
    if not amb:
        raise HTTPException(status_code=404, detail="Ambulance not found")

    query = db.query(AmbulanceLocation).filter(AmbulanceLocation.ambulance_id == id)
    if since:
        query = query.filter(AmbulanceLocation.timestamp >= since)

    points = list(
        reversed(query.order_by(AmbulanceLocation.timestamp.desc()).limit(limit).all())
    )
    return [
        {
            "id": p.id,
            "latitude": p.latitude,
            "longitude": p.longitude,
            "speed": p.speed,
            "heading": p.heading,
            "accuracy": p.accuracy,
            "is_simulated": bool(p.is_simulated),
            "timestamp": p.timestamp.isoformat() if p.timestamp else None,
        }
        for p in points
    ]


def _apply_location_point(db: Session, amb: Ambulance, loc_in: LocationUpdate) -> AmbulanceLocation:
    point_ts = loc_in.timestamp or datetime.utcnow()
    if point_ts.tzinfo is not None:
        point_ts = point_ts.replace(tzinfo=None)

    loc_hist = AmbulanceLocation(
        ambulance_id=amb.id,
        latitude=loc_in.latitude,
        longitude=loc_in.longitude,
        speed=loc_in.speed or 0.0,
        heading=loc_in.heading or 0.0,
        accuracy=loc_in.accuracy,
        is_simulated=bool(loc_in.is_simulated),
        timestamp=point_ts,
    )
    db.add(loc_hist)

    # Update live snapshot only if this point is >= existing last_location_at
    if amb.last_location_at is None or point_ts >= amb.last_location_at:
        amb.current_latitude = loc_in.latitude
        amb.current_longitude = loc_in.longitude
        amb.last_speed = loc_in.speed or 0.0
        amb.last_heading = loc_in.heading or 0.0
        amb.last_accuracy = loc_in.accuracy
        amb.last_location_at = point_ts
        amb.connection_status = "SIMULATED" if loc_in.is_simulated else "ONLINE"

    return loc_hist


@router.post("/{id}/location")
async def update_ambulance_location(
    id: str,
    loc_in: LocationUpdate,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    _authorize_ambulance_operator(current_user, id)

    amb = db.query(Ambulance).filter(Ambulance.id == id).first()
    if not amb:
        raise HTTPException(status_code=404, detail="Ambulance not found")

    loc_hist = _apply_location_point(db, amb, loc_in)
    db.commit()

    active_ref = (
        db.query(Referral)
        .filter(
            Referral.assigned_ambulance_id == id,
            Referral.status.in_(ACTIVE_REFERRAL_STATUSES),
        )
        .order_by(Referral.created_at.desc())
        .first()
    )

    status_changed = False
    if active_ref and active_ref.status in (
        ReferralStatus.ACCEPTED,
        ReferralStatus.HOSPITAL_ACCEPTED,
        ReferralStatus.AMBULANCE_ASSIGNED,
        ReferralStatus.CONNECTION_LOST,
    ):
        active_ref.status = ReferralStatus.IN_TRANSIT
        db.commit()
        status_changed = True
        log_referral_event(
            db=db,
            referral_id=active_ref.id,
            event_type="JOURNEY_STARTED",
            description=f"Ambulance {amb.vehicle_number} started live GPS transmission (status -> IN_TRANSIT).",
            actor_id=current_user.id,
        )

    extra_channels: List[str] = []
    if active_ref:
        if active_ref.phc_id:
            extra_channels.append(f"phc/{active_ref.phc_id}")
        if active_ref.assigned_hospital_id:
            extra_channels.append(f"hospital/{active_ref.assigned_hospital_id}")

    payload = {
        "ambulance_id": id,
        "vehicle_number": amb.vehicle_number,
        "latitude": amb.current_latitude,
        "longitude": amb.current_longitude,
        "speed": amb.last_speed,
        "heading": amb.last_heading,
        "accuracy": amb.last_accuracy,
        "is_simulated": bool(loc_in.is_simulated),
        "connection_status": amb.connection_status,
        "referral_id": active_ref.id if active_ref else None,
        "referral_status": active_ref.status.value if active_ref else None,
        "timestamp": loc_hist.timestamp.isoformat() if loc_hist.timestamp else datetime.utcnow().isoformat(),
    }

    await ws_manager.publish_event(
        channel=f"ambulance/{id}",
        event_type="AMBULANCE_LOCATION_UPDATED",
        data=payload,
        extra_channels=extra_channels,
    )

    if status_changed and active_ref:
        await ws_manager.publish_event(
            channel=f"ambulance/{id}",
            event_type="JOURNEY_STARTED",
            data={
                "referral_id": active_ref.id,
                "referral_code": active_ref.referral_code,
                "ambulance_id": id,
                "hospital_id": active_ref.assigned_hospital_id,
                "phc_id": active_ref.phc_id,
                "status": active_ref.status.value,
            },
            extra_channels=extra_channels,
        )

    # If referral is AT_RISK, evaluate rerouting from the newest coordinates (deduped in engine)
    if active_ref and active_ref.status == ReferralStatus.AT_RISK:
        await evaluate_rerouting(
            db=db,
            referral_id=active_ref.id,
            current_lat=amb.current_latitude,
            current_lon=amb.current_longitude,
        )

    return {
        "status": "success",
        "ambulance_id": id,
        "latitude": amb.current_latitude,
        "longitude": amb.current_longitude,
        "accuracy": amb.last_accuracy,
        "connection_status": amb.connection_status,
        "timestamp": payload["timestamp"],
    }


@router.post("/{id}/locations/batch")
async def sync_ambulance_locations_batch(
    id: str,
    batch_in: BatchLocationUpdate,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Synchronize buffered offline GPS points once rural cellular connectivity returns."""
    _authorize_ambulance_operator(current_user, id)

    amb = db.query(Ambulance).filter(Ambulance.id == id).first()
    if not amb:
        raise HTTPException(status_code=404, detail="Ambulance not found")

    if not batch_in.locations:
        return {"status": "success", "synced_count": 0}

    sorted_locs = sorted(
        batch_in.locations,
        key=lambda l: (l.timestamp.replace(tzinfo=None) if l.timestamp else datetime.utcnow()),
    )
    for loc in sorted_locs:
        _apply_location_point(db, amb, loc)

    db.commit()

    active_ref = (
        db.query(Referral)
        .filter(
            Referral.assigned_ambulance_id == id,
            Referral.status.in_(ACTIVE_REFERRAL_STATUSES),
        )
        .order_by(Referral.created_at.desc())
        .first()
    )
    extra_channels: List[str] = []
    if active_ref:
        if active_ref.status == ReferralStatus.CONNECTION_LOST:
            active_ref.status = ReferralStatus.IN_TRANSIT
            db.commit()
        if active_ref.phc_id:
            extra_channels.append(f"phc/{active_ref.phc_id}")
        if active_ref.assigned_hospital_id:
            extra_channels.append(f"hospital/{active_ref.assigned_hospital_id}")

    await ws_manager.publish_event(
        channel=f"ambulance/{id}",
        event_type="AMBULANCE_LOCATION_UPDATED",
        data={
            "ambulance_id": id,
            "vehicle_number": amb.vehicle_number,
            "latitude": amb.current_latitude,
            "longitude": amb.current_longitude,
            "speed": amb.last_speed,
            "heading": amb.last_heading,
            "accuracy": amb.last_accuracy,
            "connection_status": amb.connection_status,
            "batch_synced_count": len(sorted_locs),
            "referral_id": active_ref.id if active_ref else None,
            "timestamp": amb.last_location_at.isoformat() if amb.last_location_at else datetime.utcnow().isoformat(),
        },
        extra_channels=extra_channels,
    )

    return {
        "status": "success",
        "synced_count": len(sorted_locs),
        "latest_latitude": amb.current_latitude,
        "latest_longitude": amb.current_longitude,
    }


@router.post("/{id}/journey/{action}")
async def control_ambulance_journey(
    id: str,
    action: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Explicit Start / Pause / Stop / Arrive journey lifecycle controls for the ambulance operator."""
    _authorize_ambulance_operator(current_user, id)

    amb = db.query(Ambulance).filter(Ambulance.id == id).first()
    if not amb:
        raise HTTPException(status_code=404, detail="Ambulance not found")

    action_norm = action.lower().strip()
    if action_norm not in ("start", "pause", "stop", "arrive", "connection_lost"):
        raise HTTPException(status_code=400, detail="Unsupported journey action")

    active_ref = (
        db.query(Referral)
        .filter(
            Referral.assigned_ambulance_id == id,
            Referral.status.in_(ACTIVE_REFERRAL_STATUSES),
        )
        .order_by(Referral.created_at.desc())
        .first()
    )

    extra_channels: List[str] = []
    if active_ref:
        if active_ref.phc_id:
            extra_channels.append(f"phc/{active_ref.phc_id}")
        if active_ref.assigned_hospital_id:
            extra_channels.append(f"hospital/{active_ref.assigned_hospital_id}")

    event_type = "AMBULANCE_STATUS_CHANGED"
    if action_norm == "start":
        amb.connection_status = "ONLINE"
        amb.is_available = False if active_ref else amb.is_available
        if active_ref and active_ref.status in (
            ReferralStatus.PENDING,
            ReferralStatus.ACCEPTED,
            ReferralStatus.HOSPITAL_ACCEPTED,
            ReferralStatus.AMBULANCE_ASSIGNED,
            ReferralStatus.CONNECTION_LOST,
        ):
            active_ref.status = ReferralStatus.IN_TRANSIT
            event_type = "JOURNEY_STARTED"
            log_referral_event(
                db=db,
                referral_id=active_ref.id,
                event_type="JOURNEY_STARTED",
                description=f"Ambulance operator started live GPS journey ({amb.vehicle_number}).",
                actor_id=current_user.id,
            )
    elif action_norm == "pause":
        amb.connection_status = "PAUSED"
    elif action_norm == "stop":
        amb.connection_status = "OFFLINE"
    elif action_norm == "connection_lost":
        amb.connection_status = "CONNECTION_LOST"
        if active_ref and active_ref.status == ReferralStatus.IN_TRANSIT:
            active_ref.status = ReferralStatus.CONNECTION_LOST
            event_type = "REFERRAL_STATUS_CHANGED"
            log_referral_event(
                db=db,
                referral_id=active_ref.id,
                event_type="CONNECTION_LOST",
                description=f"Telemetry connection lost for ambulance {amb.vehicle_number}. Holding last known GPS position.",
                actor_id=current_user.id,
            )
    elif action_norm == "arrive":
        amb.connection_status = "ONLINE"
        if active_ref:
            active_ref.status = ReferralStatus.ARRIVED
            event_type = "PATIENT_ARRIVED"
            log_referral_event(
                db=db,
                referral_id=active_ref.id,
                event_type="PATIENT_ARRIVED",
                description=f"Ambulance {amb.vehicle_number} arrived at destination hospital ER bay.",
                actor_id=current_user.id,
            )

    db.commit()

    payload = {
        "ambulance_id": id,
        "vehicle_number": amb.vehicle_number,
        "connection_status": amb.connection_status,
        "referral_id": active_ref.id if active_ref else None,
        "referral_code": active_ref.referral_code if active_ref else None,
        "hospital_id": active_ref.assigned_hospital_id if active_ref else None,
        "phc_id": active_ref.phc_id if active_ref else None,
        "status": active_ref.status.value if active_ref else amb.connection_status,
        "timestamp": datetime.utcnow().isoformat(),
    }

    await ws_manager.publish_event(
        channel=f"ambulance/{id}",
        event_type=event_type,
        data=payload,
        extra_channels=extra_channels,
    )
    if active_ref and event_type != "REFERRAL_STATUS_CHANGED":
        await ws_manager.publish_event(
            channel=f"ambulance/{id}",
            event_type="REFERRAL_STATUS_CHANGED",
            data=payload,
            extra_channels=extra_channels,
        )

    return {
        "status": "success",
        "ambulance_id": id,
        "connection_status": amb.connection_status,
        "referral_status": active_ref.status.value if active_ref else None,
    }


@router.get("/{id}/route")
async def get_ambulance_route(
    id: str,
    start_lat: Optional[float] = None,
    start_lon: Optional[float] = None,
    end_lat: Optional[float] = None,
    end_lon: Optional[float] = None,
    db: Session = Depends(get_db),
):
    amb = db.query(Ambulance).filter(Ambulance.id == id).first()
    if not amb:
        raise HTTPException(status_code=404, detail="Ambulance not found")

    if start_lat is not None and start_lon is not None and end_lat is not None and end_lon is not None:
        route = await get_osrm_route(start_lat, start_lon, end_lat, end_lon)
        route["traffic_eta_minutes"] = max(route["eta_minutes"], round(route["eta_minutes"] * 1.18))
        return route

    active_ref = (
        db.query(Referral)
        .filter(
            Referral.assigned_ambulance_id == id,
            Referral.status.in_(EN_ROUTE_REFERRAL_STATUSES),
        )
        .order_by(Referral.created_at.desc())
        .first()
    )

    if active_ref and active_ref.hospital and active_ref.phc:
        s_lat = amb.current_latitude if amb.current_latitude else active_ref.phc.latitude
        s_lon = amb.current_longitude if amb.current_longitude else active_ref.phc.longitude
        e_lat = active_ref.hospital.latitude
        e_lon = active_ref.hospital.longitude

        pre_pickup = active_ref.status in (
            ReferralStatus.PENDING,
            ReferralStatus.ACCEPTED,
            ReferralStatus.HOSPITAL_ACCEPTED,
            ReferralStatus.AMBULANCE_ASSIGNED,
        )
        dist_to_phc = haversine_distance_km(s_lat, s_lon, active_ref.phc.latitude, active_ref.phc.longitude)

        if pre_pickup and dist_to_phc > 0.3:
            leg1, leg2 = await asyncio.gather(
                get_osrm_route(s_lat, s_lon, active_ref.phc.latitude, active_ref.phc.longitude),
                get_osrm_route(active_ref.phc.latitude, active_ref.phc.longitude, e_lat, e_lon),
            )
            combined_poly = list(leg1.get("polyline") or []) + list((leg2.get("polyline") or [])[1:])
            total_dist = round((leg1.get("distance_km") or 0) + (leg2.get("distance_km") or 0), 2)
            total_eta = max(1, int((leg1.get("eta_minutes") or 0) + (leg2.get("eta_minutes") or 0)))
            route = {
                "distance_km": total_dist,
                "eta_minutes": total_eta,
                "polyline": combined_poly,
                "source": leg2.get("source") or leg1.get("source") or "osrm",
                "route_phase": "PICKUP_THEN_TRANSFER",
            }
        else:
            route = await get_osrm_route(s_lat, s_lon, e_lat, e_lon)
            route["route_phase"] = "TRANSFER_TO_HOSPITAL"

        # Distinguish raw OSRM road travel time from traffic-aware heuristic ETA
        hour = datetime.now().hour
        traffic_factor = 1.25 if (8 <= hour <= 11 or 17 <= hour <= 21) else 1.10
        route["traffic_eta_minutes"] = max(route["eta_minutes"], round(route["eta_minutes"] * traffic_factor))
        route["destination_hospital_id"] = active_ref.hospital.id
        route["destination_hospital_name"] = active_ref.hospital.name
        return route

    s_lat = start_lat if start_lat is not None else amb.current_latitude
    s_lon = start_lon if start_lon is not None else amb.current_longitude

    # Fall back to nearest hospital rather than a hardcoded coordinate
    nearest_hosp = db.query(Hospital).filter(Hospital.is_active == True).first()
    all_h = db.query(Hospital).filter(Hospital.is_active == True).all()
    if all_h:
        nearest_hosp = min(
            all_h,
            key=lambda h: haversine_distance_km(s_lat, s_lon, h.latitude, h.longitude),
        )
    e_lat = nearest_hosp.latitude if nearest_hosp else 18.5250
    e_lon = nearest_hosp.longitude if nearest_hosp else 73.8710

    route = await get_osrm_route(s_lat, s_lon, e_lat, e_lon)
    route["traffic_eta_minutes"] = max(route["eta_minutes"], round(route["eta_minutes"] * 1.15))
    return route
