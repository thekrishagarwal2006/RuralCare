import csv
import io
import random
import string
from datetime import datetime, timedelta
from typing import Optional
from fastapi import APIRouter, Depends, HTTPException, UploadFile, File
from sqlalchemy.orm import Session
from pydantic import BaseModel

from app.core.database import get_db
from app.core.security import get_password_hash, require_roles
from app.websocket.connection_manager import ws_manager
from app.models.models import (
    User,
    UserRole,
    Hospital,
    HospitalResource,
    PHCCenter,
    Ambulance,
    Patient,
    Referral,
    ReferralStatus,
    ACTIVE_REFERRAL_STATUSES,
)

router = APIRouter(prefix="/admin", tags=["Admin Management"])


class RegisterHospitalRequest(BaseModel):
    name: str
    city: str = "Pune"
    district: str = "Pune"
    state: str = "Maharashtra"
    address: Optional[str] = None
    pincode: Optional[str] = None
    tier: str = "Tertiary Care"
    latitude: float
    longitude: float
    contact_number: str
    icu_total: int = 10
    general_beds_total: int = 50
    ventilators_total: int = 5
    emergency_doctors_available: int = 2
    is_demo: bool = False


class RegisterPHCRequest(BaseModel):
    name: str
    city: str = "Pune"
    district: str = "Pune"
    state: str = "Maharashtra"
    latitude: float
    longitude: float
    contact_number: str


class UpdateHospitalRequest(BaseModel):
    contact_number: Optional[str] = None
    tier: Optional[str] = None
    city: Optional[str] = None
    district: Optional[str] = None
    state: Optional[str] = None
    address: Optional[str] = None
    latitude: Optional[float] = None
    longitude: Optional[float] = None
    icu_total: Optional[int] = None
    general_beds_total: Optional[int] = None
    ventilators_total: Optional[int] = None
    is_active: Optional[bool] = None
    is_demo: Optional[bool] = None


class RegisterAmbulanceRequest(BaseModel):
    vehicle_number: str
    driver_name: str
    driver_phone: str
    ambulance_type: str = "ALS"
    has_ventilator: bool = True
    has_oxygen_cylinder: bool = True
    has_cardiac_monitor: bool = True
    has_defibrillator: bool = True
    home_hospital_id: Optional[str] = None
    latitude: float = 18.525143
    longitude: float = 73.869566


def generate_random_password(length: int = 10) -> str:
    chars = string.ascii_letters + string.digits + "!@#$"
    return "".join(random.choice(chars) for _ in range(length))


@router.get("/stats")
def get_system_stats(
    current_user: User = Depends(require_roles([UserRole.ADMIN, UserRole.COMMAND_CENTER])),
    db: Session = Depends(get_db),
):
    """System-wide operational metrics for Super Admin Dashboard."""
    total_hospitals = db.query(Hospital).count()
    total_phcs = db.query(PHCCenter).count()
    total_ambulances = db.query(Ambulance).count()
    total_users = db.query(User).count()

    resources = db.query(HospitalResource).all()
    total_icu_capacity = sum(r.icu_total for r in resources)
    total_icu_occupied = sum(r.icu_occupied + (r.icu_reserved or 0) for r in resources)
    total_icu_available = sum(r.icu_available for r in resources)

    active_referrals = (
        db.query(Referral).filter(Referral.status.in_(ACTIVE_REFERRAL_STATUSES)).count()
    )

    return {
        "total_hospitals": total_hospitals,
        "total_phcs": total_phcs,
        "total_ambulances": total_ambulances,
        "total_users": total_users,
        "icu_total_capacity": total_icu_capacity,
        "icu_available": total_icu_available,
        "icu_occupancy_pct": round((total_icu_occupied / max(1, total_icu_capacity)) * 100, 1),
        "active_emergency_referrals": active_referrals,
    }


@router.get("/hospitals")
def list_hospitals_admin(
    state: Optional[str] = None,
    district: Optional[str] = None,
    city: Optional[str] = None,
    current_user: User = Depends(require_roles([UserRole.ADMIN, UserRole.COMMAND_CENTER])),
    db: Session = Depends(get_db),
):
    """List registered hospitals filtered by State/District/City using bulk queries."""
    hosp_q = db.query(Hospital)
    if state:
        hosp_q = hosp_q.filter(Hospital.state == state)
    if district:
        hosp_q = hosp_q.filter(Hospital.district == district)
    if city:
        hosp_q = hosp_q.filter(Hospital.city == city)
    hospitals = hosp_q.all()
    resources_by_hosp = {r.hospital_id: r for r in db.query(HospitalResource).all()}
    staff_users = (
        db.query(User)
        .filter(User.role == UserRole.HOSPITAL_STAFF, User.associated_entity_id.isnot(None))
        .all()
    )
    users_by_hosp = {u.associated_entity_id: u for u in staff_users}

    results = []
    for h in hospitals:
        res = resources_by_hosp.get(h.id)
        admin_user = users_by_hosp.get(h.id)
        results.append(
            {
                "id": h.id,
                "hospital_code": h.hospital_code or f"HOSP-{h.district.upper()[:4]}-{h.id[:4]}",
                "name": h.name,
                "state": h.state,
                "district": h.district,
                "city": h.city or h.district,
                "address": h.address,
                "pincode": h.pincode,
                "tier": h.tier,
                "latitude": h.latitude,
                "longitude": h.longitude,
                "contact_number": h.contact_number,
                "is_demo": bool(h.is_demo),
                "icu_available": res.icu_available if res else 0,
                "icu_reserved": res.icu_reserved if res else 0,
                "icu_total": res.icu_total if res else 0,
                "ventilators_available": res.ventilators_available if res else 0,
                "admin_username": admin_user.username if admin_user else "N/A",
                "admin_email": admin_user.email if admin_user else "N/A",
            }
        )
    return results


@router.post("/hospitals")
def register_new_hospital(
    req: RegisterHospitalRequest,
    current_user: User = Depends(require_roles([UserRole.ADMIN])),
    db: Session = Depends(get_db),
):
    """Register a new hospital and auto-provision unique, non-repeating admin credentials."""
    count = db.query(Hospital).count() + 1
    clean_district = req.district.upper().replace(" ", "")[:4]
    hospital_code = f"HOSP-{clean_district}-{count:02d}"

    base_username = f"hosp_{req.name.lower().split()[0]}_{count}"
    username = base_username
    suffix = 1
    while db.query(User).filter(User.username == username).first() is not None:
        username = f"{base_username}_{suffix}"
        suffix += 1

    auto_password = generate_random_password(10)
    email = f"{username}@ruralcare.gov.in"

    hospital = Hospital(
        hospital_code=hospital_code,
        name=req.name,
        city=req.city,
        district=req.district,
        state=req.state,
        address=req.address,
        pincode=req.pincode,
        tier=req.tier,
        latitude=req.latitude,
        longitude=req.longitude,
        contact_number=req.contact_number,
        is_active=True,
        is_demo=req.is_demo,
    )
    db.add(hospital)
    db.flush()

    resource = HospitalResource(
        hospital_id=hospital.id,
        icu_total=req.icu_total,
        icu_occupied=0,
        icu_reserved=0,
        general_beds_total=req.general_beds_total,
        general_beds_occupied=0,
        ventilators_total=req.ventilators_total,
        ventilators_occupied=0,
        ventilators_reserved=0,
        emergency_doctors_available=req.emergency_doctors_available,
    )
    db.add(resource)

    user = User(
        username=username,
        email=email,
        hashed_password=get_password_hash(auto_password),
        full_name=f"{req.name} ER Admin",
        role=UserRole.HOSPITAL_STAFF,
        associated_entity_id=hospital.id,
    )
    db.add(user)
    db.commit()

    return {
        "status": "SUCCESS",
        "message": f"Hospital '{req.name}' successfully registered.",
        "hospital_id": hospital.id,
        "hospital_code": hospital_code,
        "provisioned_credentials": {
            "username": username,
            "temporary_password": auto_password,
            "email": email,
        },
    }


@router.get("/phcs")
def list_phcs_admin(
    current_user: User = Depends(require_roles([UserRole.ADMIN, UserRole.COMMAND_CENTER])),
    db: Session = Depends(get_db),
):
    """List all registered rural PHCs using bulk queries (no N+1) with doctor accounts."""
    phcs = db.query(PHCCenter).all()
    doc_users = (
        db.query(User)
        .filter(User.role == UserRole.PHC_DOCTOR, User.associated_entity_id.isnot(None))
        .all()
    )
    users_by_phc = {u.associated_entity_id: u for u in doc_users}

    results = []
    for p in phcs:
        doc_user = users_by_phc.get(p.id)
        results.append(
            {
                "id": p.id,
                "name": p.name,
                "district": p.district,
                "latitude": p.latitude,
                "longitude": p.longitude,
                "contact_number": p.contact_number,
                "doctor_username": doc_user.username if doc_user else "N/A",
                "doctor_email": doc_user.email if doc_user else "N/A",
            }
        )
    return results


@router.post("/phcs")
def register_new_phc(
    req: RegisterPHCRequest,
    current_user: User = Depends(require_roles([UserRole.ADMIN])),
    db: Session = Depends(get_db),
):
    """Register a new PHC and provision unique doctor credentials."""
    count = db.query(PHCCenter).count() + 1
    base_username = f"phc_{req.name.lower().split()[0]}_{count}"
    username = base_username
    suffix = 1
    while db.query(User).filter(User.username == username).first() is not None:
        username = f"{base_username}_{suffix}"
        suffix += 1

    auto_password = generate_random_password(10)
    email = f"{username}@phc.gov.in"

    phc = PHCCenter(
        name=req.name,
        city=req.city,
        district=req.district,
        state=req.state,
        latitude=req.latitude,
        longitude=req.longitude,
        contact_number=req.contact_number,
    )
    db.add(phc)
    db.flush()

    user = User(
        username=username,
        email=email,
        hashed_password=get_password_hash(auto_password),
        full_name=f"Dr. {req.name.split()[0]} Medical Officer",
        role=UserRole.PHC_DOCTOR,
        associated_entity_id=phc.id,
    )
    db.add(user)
    db.commit()

    return {
        "status": "SUCCESS",
        "message": f"PHC '{req.name}' successfully registered.",
        "phc_id": phc.id,
        "provisioned_credentials": {
            "username": username,
            "temporary_password": auto_password,
            "email": email,
        },
    }


@router.put("/hospitals/{hospital_id}")
async def update_hospital_admin(
    hospital_id: str,
    req: UpdateHospitalRequest,
    current_user: User = Depends(require_roles([UserRole.ADMIN])),
    db: Session = Depends(get_db),
):
    """Update hospital verification status, ER contact, coordinates, and bed capacities."""
    hosp = db.query(Hospital).filter(Hospital.id == hospital_id).first()
    if not hosp:
        raise HTTPException(status_code=404, detail="Hospital not found")

    if req.contact_number is not None:
        hosp.contact_number = req.contact_number
    if req.tier is not None:
        hosp.tier = req.tier
    if req.city is not None:
        hosp.city = req.city
    if req.district is not None:
        hosp.district = req.district
    if req.state is not None:
        hosp.state = req.state
    if req.address is not None:
        hosp.address = req.address
    if req.latitude is not None:
        hosp.latitude = req.latitude
    if req.longitude is not None:
        hosp.longitude = req.longitude
    if req.is_active is not None:
        hosp.is_active = req.is_active
    if req.is_demo is not None:
        hosp.is_demo = req.is_demo

    res = hosp.resources
    if res:
        if req.icu_total is not None:
            res.icu_total = max(0, req.icu_total)
            res.icu_occupied = min(res.icu_occupied, res.icu_total)
        if req.general_beds_total is not None:
            res.general_beds_total = max(0, req.general_beds_total)
            res.general_beds_occupied = min(res.general_beds_occupied, res.general_beds_total)
        if req.ventilators_total is not None:
            res.ventilators_total = max(0, req.ventilators_total)
            res.ventilators_occupied = min(res.ventilators_occupied, res.ventilators_total)

    db.commit()
    db.refresh(hosp)

    if res:
        await ws_manager.publish_event(
            channel=f"hospital/{hosp.id}",
            event_type="RESOURCE_CHANGED",
            data={
                "hospital_id": hosp.id,
                "hospital_name": hosp.name,
                "icu_available": res.icu_available,
                "icu_total": res.icu_total,
                "ventilators_available": res.ventilators_available,
                "oxygen_available": res.oxygen_available,
                "is_demo": bool(hosp.is_demo),
            },
            extra_channels=["network"],
        )

    return {
        "status": "SUCCESS",
        "hospital_id": hosp.id,
        "name": hosp.name,
        "contact_number": hosp.contact_number,
        "is_demo": bool(hosp.is_demo),
        "is_active": bool(hosp.is_active),
        "icu_total": res.icu_total if res else 0,
    }


@router.post("/users/{username}/reset-password")
def reset_user_password(
    username: str,
    current_user: User = Depends(require_roles([UserRole.ADMIN])),
    db: Session = Depends(get_db),
):
    """Issue a new temporary salted bcrypt password for an onboarded facility user."""
    target = db.query(User).filter(User.username == username).first()
    if not target:
        raise HTTPException(status_code=404, detail="User not found")

    temp_pw = generate_random_password(12)
    target.hashed_password = get_password_hash(temp_pw)
    db.commit()
    return {
        "status": "SUCCESS",
        "username": target.username,
        "temporary_password": temp_pw,
    }


@router.get("/ambulances")
def list_ambulances_admin(
    current_user: User = Depends(require_roles([UserRole.ADMIN, UserRole.COMMAND_CENTER])),
    db: Session = Depends(get_db),
):
    ambulances = db.query(Ambulance).all()
    ops = (
        db.query(User)
        .filter(User.role == UserRole.AMBULANCE_OPERATOR, User.associated_entity_id.isnot(None))
        .all()
    )
    users_by_amb = {u.associated_entity_id: u for u in ops}
    hosps_by_id = {h.id: h.name for h in db.query(Hospital).all()}
    amb_completed: dict = {}
    for amb_id, st in (
        db.query(Referral.assigned_ambulance_id, Referral.status)
        .filter(Referral.assigned_ambulance_id.isnot(None))
        .all()
    ):
        if st == ReferralStatus.COMPLETED:
            amb_completed[amb_id] = amb_completed.get(amb_id, 0) + 1

    return [
        {
            "id": a.id,
            "vehicle_number": a.vehicle_number,
            "driver_name": a.driver_name,
            "driver_phone": a.driver_phone,
            "ambulance_type": a.ambulance_type or "ALS",
            "has_ventilator": bool(a.has_ventilator),
            "has_oxygen_cylinder": bool(a.has_oxygen_cylinder),
            "home_hospital_name": hosps_by_id.get(a.home_hospital_id, "Regional Hub"),
            "connection_status": a.connection_status or "OFFLINE",
            "is_available": bool(a.is_available),
            "completed_trips_count": amb_completed.get(a.id, 0),
            "operator_username": users_by_amb[a.id].username if a.id in users_by_amb else "N/A",
        }
        for a in ambulances
    ]


@router.post("/ambulances")
def register_new_ambulance(
    req: RegisterAmbulanceRequest,
    current_user: User = Depends(require_roles([UserRole.ADMIN])),
    db: Session = Depends(get_db),
):
    """Register a field ambulance and provision a unique AMBULANCE_OPERATOR login."""
    if db.query(Ambulance).filter(Ambulance.vehicle_number == req.vehicle_number).first():
        raise HTTPException(status_code=409, detail="Vehicle number already registered")

    count = db.query(Ambulance).count() + 1
    username = f"driver{count}"
    suffix = 1
    while db.query(User).filter(User.username == username).first() is not None:
        username = f"driver{count}_{suffix}"
        suffix += 1

    auto_password = generate_random_password(10)
    email = f"{username}@ruralcare.gov.in"

    amb = Ambulance(
        vehicle_number=req.vehicle_number,
        driver_name=req.driver_name,
        driver_phone=req.driver_phone,
        ambulance_type=req.ambulance_type,
        has_ventilator=req.has_ventilator,
        has_oxygen_cylinder=req.has_oxygen_cylinder,
        has_cardiac_monitor=req.has_cardiac_monitor,
        has_defibrillator=req.has_defibrillator,
        home_hospital_id=req.home_hospital_id,
        current_latitude=req.latitude,
        current_longitude=req.longitude,
        connection_status="OFFLINE",
        is_available=True,
    )
    db.add(amb)
    db.flush()

    op_user = User(
        username=username,
        email=email,
        hashed_password=get_password_hash(auto_password),
        full_name=f"{req.driver_name} ({req.ambulance_type} Driver)",
        role=UserRole.AMBULANCE_OPERATOR,
        associated_entity_id=amb.id,
    )
    db.add(op_user)
    db.commit()

    return {
        "status": "SUCCESS",
        "ambulance_id": amb.id,
        "vehicle_number": amb.vehicle_number,
        "provisioned_credentials": {
            "username": username,
            "temporary_password": auto_password,
            "email": email,
        },
    }


@router.post("/hospitals/import-csv")
async def bulk_import_hospitals_csv(
    file: UploadFile = File(...),
    current_user: User = Depends(require_roles([UserRole.ADMIN])),
    db: Session = Depends(get_db),
):
    """
    Bulk onboard verified hospitals across any State/District/City in India from CSV.
    Required columns: name, state, district, city, latitude, longitude, contact_number
    Optional: tier, icu_total, general_beds_total, ventilators_total, is_demo
    """
    raw_bytes = await file.read()
    try:
        content = raw_bytes.decode("utf-8-sig")
    except UnicodeDecodeError:
        raise HTTPException(status_code=400, detail="CSV must be UTF-8 encoded")

    reader = csv.DictReader(io.StringIO(content))
    existing_names = {h.name.strip().lower() for h in db.query(Hospital).all()}
    count = db.query(Hospital).count()
    created = []
    skipped = []

    for row in reader:
        name = (row.get("name") or "").strip()
        if not name or name.lower() in existing_names:
            skipped.append(name or "(blank row)")
            continue
        try:
            lat = float(row["latitude"])
            lon = float(row["longitude"])
        except (KeyError, ValueError, TypeError):
            skipped.append(name)
            continue

        state = (row.get("state") or "Maharashtra").strip()
        district = (row.get("district") or "Pune").strip()
        city = (row.get("city") or district).strip()
        contact = (row.get("contact_number") or "+91 20 0000 0000").strip()
        tier = (row.get("tier") or "Tertiary Specialty").strip()
        icu_total = max(0, int(row.get("icu_total") or 10))
        gen_total = max(0, int(row.get("general_beds_total") or 50))
        vent_total = max(0, int(row.get("ventilators_total") or 5))
        is_demo = str(row.get("is_demo") or "false").strip().lower() in ("1", "true", "yes")

        count += 1
        clean_city = city.upper().replace(" ", "")[:4] or "IND"
        hosp_code = f"HOSP-{clean_city}-{count:03d}"

        first_word = "".join(c for c in name.lower().split()[0] if c.isalnum()) or f"h{count}"
        username = f"hosp_{first_word}_{count}"
        suffix = 1
        while db.query(User).filter(User.username == username).first() is not None:
            username = f"hosp_{first_word}_{count}_{suffix}"
            suffix += 1
        auto_pw = generate_random_password(10)

        hosp = Hospital(
            hospital_code=hosp_code,
            name=name,
            state=state,
            district=district,
            city=city,
            tier=tier,
            latitude=lat,
            longitude=lon,
            contact_number=contact,
            is_active=True,
            is_demo=is_demo,
        )
        db.add(hosp)
        db.flush()

        db.add(
            HospitalResource(
                hospital_id=hosp.id,
                icu_total=icu_total,
                icu_occupied=0,
                icu_reserved=0,
                general_beds_total=gen_total,
                general_beds_occupied=0,
                ventilators_total=vent_total,
                ventilators_occupied=0,
                ventilators_reserved=0,
                oxygen_available=True,
                emergency_doctors_available=3,
            )
        )
        db.add(
            User(
                username=username,
                email=f"{username}@ruralcare.gov.in",
                hashed_password=get_password_hash(auto_pw),
                full_name=f"{name[:35]} ER Admin",
                role=UserRole.HOSPITAL_STAFF,
                associated_entity_id=hosp.id,
            )
        )
        existing_names.add(name.lower())
        created.append({
            "hospital_code": hosp_code,
            "name": name,
            "city": city,
            "username": username,
            "temporary_password": auto_pw,
        })

    db.commit()
    return {
        "status": "SUCCESS",
        "imported_count": len(created),
        "skipped_count": len(skipped),
        "created": created,
    }


@router.post("/ambulances/import-csv")
async def bulk_import_ambulances_csv(
    file: UploadFile = File(...),
    current_user: User = Depends(require_roles([UserRole.ADMIN])),
    db: Session = Depends(get_db),
):
    """
    Bulk onboard real fleet ambulances from UTF-8 CSV and provision AMBULANCE_OPERATOR logins.
    Required columns: vehicle_number, driver_name, driver_phone
    Optional: ambulance_type, home_hospital_id, home_hospital_name, latitude, longitude,
              has_ventilator, has_oxygen_cylinder, has_cardiac_monitor, has_defibrillator
    """
    raw_bytes = await file.read()
    try:
        content = raw_bytes.decode("utf-8-sig")
    except UnicodeDecodeError:
        raise HTTPException(status_code=400, detail="CSV must be UTF-8 encoded")

    reader = csv.DictReader(io.StringIO(content))
    existing_vehicles = {a.vehicle_number.strip().upper() for a in db.query(Ambulance).all()}
    hospitals = db.query(Hospital).all()
    hosp_by_id = {h.id: h for h in hospitals}
    hosp_by_name = {h.name.strip().lower(): h for h in hospitals}
    default_hosp = hospitals[0] if hospitals else None

    count = db.query(Ambulance).count()
    created = []
    skipped = []

    def _to_bool(val, default=True):
        if val is None or str(val).strip() == "":
            return default
        return str(val).strip().lower() in ("1", "true", "yes", "y")

    for row in reader:
        veh = (row.get("vehicle_number") or "").strip().upper()
        driver_name = (row.get("driver_name") or "").strip()
        driver_phone = (row.get("driver_phone") or "").strip()
        if not veh or not driver_name or not driver_phone or veh in existing_vehicles:
            skipped.append(veh or "(blank row)")
            continue

        home_hosp = hosp_by_id.get((row.get("home_hospital_id") or "").strip())
        if not home_hosp and row.get("home_hospital_name"):
            home_hosp = hosp_by_name.get(row["home_hospital_name"].strip().lower())
        if not home_hosp:
            home_hosp = default_hosp

        try:
            lat = float(row["latitude"]) if row.get("latitude") else (home_hosp.latitude if home_hosp else 18.5204)
            lon = float(row["longitude"]) if row.get("longitude") else (home_hosp.longitude if home_hosp else 73.8567)
        except (ValueError, TypeError):
            skipped.append(veh)
            continue

        amb_type = (row.get("ambulance_type") or "ALS").strip().upper()
        if amb_type not in ("ALS", "BLS", "ICU"):
            amb_type = "ALS"

        count += 1
        username = f"driver{count}"
        suffix = 1
        while db.query(User).filter(User.username == username).first() is not None:
            username = f"driver{count}_{suffix}"
            suffix += 1
        auto_pw = generate_random_password(10)

        amb = Ambulance(
            vehicle_number=veh,
            driver_name=driver_name,
            driver_phone=driver_phone,
            ambulance_type=amb_type,
            has_ventilator=_to_bool(row.get("has_ventilator"), amb_type in ("ALS", "ICU")),
            has_oxygen_cylinder=_to_bool(row.get("has_oxygen_cylinder"), True),
            has_cardiac_monitor=_to_bool(row.get("has_cardiac_monitor"), amb_type in ("ALS", "ICU")),
            has_defibrillator=_to_bool(row.get("has_defibrillator"), amb_type in ("ALS", "ICU")),
            home_hospital_id=home_hosp.id if home_hosp else None,
            current_latitude=lat,
            current_longitude=lon,
            connection_status="OFFLINE",
            is_available=True,
        )
        db.add(amb)
        db.flush()

        db.add(
            User(
                username=username,
                email=f"{username}@ruralcare.gov.in",
                hashed_password=get_password_hash(auto_pw),
                full_name=f"{driver_name} ({amb_type} Driver)",
                role=UserRole.AMBULANCE_OPERATOR,
                associated_entity_id=amb.id,
            )
        )
        existing_vehicles.add(veh)
        created.append({
            "ambulance_id": amb.id,
            "vehicle_number": veh,
            "driver_name": driver_name,
            "username": username,
            "temporary_password": auto_pw,
        })

    db.commit()
    return {
        "status": "SUCCESS",
        "imported_count": len(created),
        "skipped_count": len(skipped),
        "created": created,
    }


@router.post("/privacy/anonymize-archived")
def anonymize_archived_patient_pii(
    older_than_days: int = 30,
    current_user: User = Depends(require_roles([UserRole.ADMIN])),
    db: Session = Depends(get_db),
):
    """
    DPDP Act data minimization: masks identifying patient PII (name, phone, history)
    on completed/cancelled referrals older than retention threshold.
    """
    cutoff = datetime.utcnow() - timedelta(days=max(0, older_than_days))
    archived_refs = (
        db.query(Referral)
        .filter(
            Referral.status.in_([ReferralStatus.COMPLETED, ReferralStatus.CANCELLED]),
            Referral.updated_at <= cutoff,
        )
        .all()
    )

    masked = 0
    for ref in archived_refs:
        pat = db.query(Patient).filter(Patient.id == ref.patient_id).first()
        if pat and not pat.name.startswith("ANON-"):
            pat.name = f"ANON-{ref.referral_code}"
            pat.contact_number = None
            pat.medical_history = None
            masked += 1

    db.commit()
    return {
        "status": "SUCCESS",
        "older_than_days": older_than_days,
        "anonymized_patients": masked,
    }


@router.get("/users")
def list_users_admin(
    current_user: User = Depends(require_roles([UserRole.ADMIN])),
    db: Session = Depends(get_db),
):
    """List user accounts with role & linked facility metadata (excluding credential hashes)."""
    users = db.query(User).order_by(User.role.asc(), User.username.asc()).all()
    return [
        {
            "id": u.id,
            "username": u.username,
            "email": u.email,
            "full_name": u.full_name,
            "role": u.role.value,
            "associated_entity_id": u.associated_entity_id,
            "created_at": u.created_at,
        }
        for u in users
    ]


@router.get("/health")
def get_admin_system_health(
    current_user: User = Depends(require_roles([UserRole.ADMIN, UserRole.COMMAND_CENTER])),
    db: Session = Depends(get_db),
):
    """Real-time system telemetry readout inside authenticated /api/v1 namespace."""
    from datetime import timezone
    from sqlalchemy import text
    from app.core.config import settings
    from app.websocket.connection_manager import ws_manager

    db_ok = True
    try:
        db.execute(text("SELECT 1"))
    except Exception:
        db_ok = False

    ws_total = sum(len(conns) for conns in ws_manager.active_connections.values())
    return {
        "status": "healthy" if db_ok else "degraded",
        "environment": settings.ENVIRONMENT,
        "database_connected": db_ok,
        "redis_connected": ws_manager.redis is not None,
        "active_ws_channels": len(ws_manager.active_connections),
        "active_ws_connections": ws_total,
        "timestamp": datetime.now(timezone.utc).isoformat(),
    }
