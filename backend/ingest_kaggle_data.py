import csv
import os
import sys
import random
from sqlalchemy.orm import Session

# Setup python path
sys.path.insert(0, os.path.abspath(os.path.dirname(__file__)))

from app.core.database import SessionLocal, engine, Base
from app.core.security import get_password_hash
from app.models.models import (
    User, UserRole, PHCCenter, Hospital, HospitalResource, Ambulance,
    Patient, Referral, ReferralRequirement, ReferralStatus
)

def create_geolocations_csv_if_missing():
    geo_path = os.path.join(os.path.dirname(__file__), "..", "database", "city_coordinates.csv")
    # Coordinates mapping for Indian cities from the dataset
    city_coords = {
        "pune": (18.5204, 73.8567, "Maharashtra"),
        "mumbai": (19.0760, 72.8777, "Maharashtra"),
        "thane": (19.2183, 72.9781, "Maharashtra"),
        "nagpur": (21.1458, 79.0882, "Maharashtra"),
        "nashik": (19.9975, 73.7898, "Maharashtra"),
        "aurangabad": (19.8762, 75.3433, "Maharashtra"),
        "solapur": (17.6599, 75.9064, "Maharashtra"),
        "kolhapur": (16.7050, 74.2433, "Maharashtra"),
        "sangli": (16.8524, 74.5815, "Maharashtra"),
        "ahmednagar": (19.0948, 74.7480, "Maharashtra"),
        "baramati": (18.1517, 74.5772, "Maharashtra"),
        "bangalore": (12.9716, 77.5946, "Karnataka"),
        "mysore": (12.2958, 76.6394, "Karnataka"),
        "hubli": (15.3647, 75.1240, "Karnataka"),
        "belgaum": (15.8497, 74.4977, "Karnataka"),
        "mangalore": (12.9141, 74.8560, "Karnataka"),
        "chennai": (13.0827, 80.2707, "Tamilnadu"),
        "coimbatore": (11.0168, 76.9558, "Tamilnadu"),
        "madurai": (9.9252, 78.1198, "Tamilnadu"),
        "salem": (11.6643, 78.1460, "Tamilnadu"),
        "delhi": (28.6139, 77.2090, "Delhi"),
        "ahmedabad": (23.0225, 72.5714, "Gujarat"),
        "vadodara": (22.3072, 73.1812, "Gujarat"),
        "surat": (21.1702, 72.8311, "Gujarat"),
        "hyderabad": (17.3850, 78.4867, "Telangana"),
        "secunderabad": (17.4399, 78.4983, "Telangana"),
        "kolkata": (22.5726, 88.3639, "West Bengal"),
        "lucknow": (26.8467, 80.9462, "Uttar Pradesh"),
        "kanpur": (26.4499, 80.3319, "Uttar Pradesh"),
        "jaipur": (26.9124, 75.7873, "Rajasthan")
    }
    return city_coords

def import_real_kaggle_dataset():
    """
    Ingests authentic hospital records from the Kaggle dataset into RuralCare database.
    Auto-generates non-repeating unique login credentials for every hospital and PHC.
    """
    print("Initializing Database tables...")
    Base.metadata.create_all(bind=engine)
    db: Session = SessionLocal()

    csv_path = os.path.join(os.path.dirname(__file__), "..", "database", "hospitals_india_directory.csv")
    if not os.path.exists(csv_path):
        print(f"Error: Dataset not found at {csv_path}")
        return

    city_coords = create_geolocations_csv_if_missing()

    # Clear previous seed
    try:
        db.query(ReferralRequirement).delete()
        db.query(Referral).delete()
        db.query(Patient).delete()
        db.query(HospitalResource).delete()
        db.query(Hospital).delete()
        db.query(PHCCenter).delete()
        db.query(Ambulance).delete()
        db.query(User).delete()
        db.commit()
    except Exception as e:
        db.rollback()

    print("Importing real hospital directory from Kaggle dataset...")

    hospitals_to_seed = []
    seen_names = set()

    with open(csv_path, mode="r", encoding="utf-8") as f:
        reader = csv.DictReader(f)
        for row in reader:
            hosp_name = row.get("Hospital", "").strip()
            state = row.get("State", "").strip()
            city = row.get("City", "").strip()
            local_address = row.get("LocalAddress", "").strip()
            pincode = row.get("Pincode", "").strip()

            if not hosp_name or hosp_name in seen_names:
                continue

            city_key = city.lower().strip()
            # Prioritize Maharashtra and Pune/Mumbai region, plus major hubs across India
            if city_key in city_coords or state.lower() in ["maharashtra", "karnataka", "tamilnadu", "delhi", "gujarat"]:
                base_lat, base_lon, default_state = city_coords.get(city_key, (18.5204, 73.8567, "Maharashtra"))
                # Add micro-variation for realistic street-level spread (+/- ~2-5 km)
                jitter_lat = base_lat + random.uniform(-0.04, 0.04)
                jitter_lon = base_lon + random.uniform(-0.04, 0.04)

                seen_names.add(hosp_name)
                hospitals_to_seed.append({
                    "name": hosp_name,
                    "city": city,
                    "state": state or default_state,
                    "district": city,
                    "address": local_address,
                    "pincode": pincode,
                    "latitude": round(jitter_lat, 6),
                    "longitude": round(jitter_lon, 6)
                })

            if len(hospitals_to_seed) >= 50: # Select top 50 highly realistic authentic hospitals
                break

    print(f"Extracted {len(hospitals_to_seed)} authentic healthcare institutions from Kaggle dataset.")

    # 1. Add Hospitals, Resources, and Unique Admin Accounts
    all_users = []
    created_hospitals = []

    for idx, h_data in enumerate(hospitals_to_seed, start=1):
        clean_city = h_data["city"].upper().replace(" ", "")[:4]
        hosp_code = f"HOSP-{clean_city}-{idx:02d}"

        # Clean unique username
        name_clean = "".join(c for c in h_data["name"].lower().split()[0] if c.isalnum())
        username = f"hosp_{name_clean}_{idx}"
        password = f"{name_clean.capitalize()}@2026Secure"
        email = f"{username}@ruralcare.gov.in"

        # Realistic bed and ICU capacity profiles based on hospital name
        is_large = any(term in h_data["name"].lower() for term in ["speciality", "superspeciality", "institute", "research", "medical college", "general"])
        icu_total = random.randint(15, 35) if is_large else random.randint(6, 14)
        icu_occ = icu_total - (1 if idx == 1 else random.randint(2, 6)) # Hospital #1 has 1 ICU bed available for demo!
        general_beds = random.randint(120, 350) if is_large else random.randint(40, 80)
        general_occ = int(general_beds * random.uniform(0.7, 0.9))
        ventilators = max(2, int(icu_total * 0.6))
        vent_occ = max(1, ventilators - random.randint(1, 3))

        hospital = Hospital(
            hospital_code=hosp_code,
            name=h_data["name"],
            district=h_data["district"],
            state=h_data["state"],
            tier="Tertiary Multi-Specialty" if is_large else "Secondary Referral Hospital",
            latitude=h_data["latitude"],
            longitude=h_data["longitude"],
            contact_number=f"+91 {random.randint(7000000000, 9999999999)}",
            is_active=True
        )
        db.add(hospital)
        db.flush()
        created_hospitals.append(hospital)

        # Hospital Resources
        res = HospitalResource(
            hospital_id=hospital.id,
            icu_total=icu_total,
            icu_occupied=max(0, icu_occ),
            general_beds_total=general_beds,
            general_beds_occupied=general_occ,
            ventilators_total=ventilators,
            ventilators_occupied=vent_occ,
            oxygen_available=True,
            blood_units_available=random.randint(15, 60),
            emergency_doctors_available=random.randint(2, 8),
            specialists_available=random.randint(4, 15)
        )
        db.add(res)

        # Unique Non-Repeating Hospital Admin User
        admin_user = User(
            username=username,
            email=email,
            hashed_password=get_password_hash(password),
            full_name=f"{h_data['name'][:30]} Admin",
            role=UserRole.HOSPITAL_STAFF,
            associated_entity_id=hospital.id
        )
        all_users.append(admin_user)

    db.commit()
    print("All hospitals and individual admin accounts stored successfully!")

    # 2. Seed Rural Primary Health Centres (PHCs)
    phcs = [
        {"id": "phc-shirur-01", "name": "Shirur Primary Health Centre", "district": "Pune", "lat": 18.8286, "lon": 74.3789, "contact": "+91 2138 222100", "user": "phc_shirur", "pass": "ShirurDoctor@2026"},
        {"id": "phc-khed-02", "name": "Khed Rural Health Centre", "district": "Pune", "lat": 18.8500, "lon": 73.9167, "contact": "+91 2135 222050", "user": "phc_khed", "pass": "KhedDoctor@2026"},
        {"id": "phc-junnar-03", "name": "Junnar Rural Hospital", "district": "Pune", "lat": 19.2064, "lon": 73.8767, "contact": "+91 2132 222010", "user": "phc_junnar", "pass": "JunnarDoctor@2026"},
        {"id": "phc-baramati-04", "name": "Baramati Sub-District Hospital", "district": "Pune", "lat": 18.1517, "lon": 74.5772, "contact": "+91 2112 222150", "user": "phc_baramati", "pass": "BaramatiDoctor@2026"},
        {"id": "phc-bhor-05", "name": "Bhor Primary Health Centre", "district": "Pune", "lat": 18.1633, "lon": 73.8475, "contact": "+91 2113 222040", "user": "phc_bhor", "pass": "BhorDoctor@2026"}
    ]

    for p in phcs:
        phc = PHCCenter(
            id=p["id"],
            name=p["name"],
            district=p["district"],
            state="Maharashtra",
            latitude=p["lat"],
            longitude=p["lon"],
            contact_number=p["contact"]
        )
        db.add(phc)
        db.flush()

        user = User(
            username=p["user"],
            email=f"{p['user']}@phc.gov.in",
            hashed_password=get_password_hash(p["pass"]),
            full_name=f"Dr. Medical Officer ({p['name'].split()[0]})",
            role=UserRole.PHC_DOCTOR,
            associated_entity_id=phc.id
        )
        all_users.append(user)

    # 3. Seed Ambulances
    amb_1 = Ambulance(
        id="amb-1001",
        vehicle_number="MH-12-AM-1001",
        driver_name="Ramesh Pawar",
        driver_phone="+91 98220 11223",
        ambulance_type="ALS",
        has_ventilator=True,
        has_oxygen_cylinder=True,
        has_cardiac_monitor=True,
        has_defibrillator=True,
        home_hospital_id=created_hospitals[0].id,
        current_latitude=18.8286,
        current_longitude=74.3789,
        is_available=True
    )
    amb_2 = Ambulance(
        id="amb-1002",
        vehicle_number="MH-12-AM-1002",
        driver_name="Suresh Patil",
        driver_phone="+91 98220 44556",
        ambulance_type="ALS",
        has_ventilator=True,
        has_oxygen_cylinder=True,
        has_cardiac_monitor=True,
        has_defibrillator=True,
        home_hospital_id=created_hospitals[1].id,
        current_latitude=18.8500,
        current_longitude=73.9167,
        is_available=True
    )
    db.add_all([amb_1, amb_2])
    db.flush()

    # Ambulance Drivers
    all_users.extend([
        User(
            username="driver1",
            email="driver1@ruralcare.gov.in",
            hashed_password=get_password_hash("driver123"),
            full_name="Ramesh Pawar (ALS Driver)",
            role=UserRole.AMBULANCE_OPERATOR,
            associated_entity_id=amb_1.id
        ),
        User(
            username="driver2",
            email="driver2@ruralcare.gov.in",
            hashed_password=get_password_hash("driver123"),
            full_name="Suresh Patil (ALS Driver)",
            role=UserRole.AMBULANCE_OPERATOR,
            associated_entity_id=amb_2.id
        ),
        User(
            username="command1",
            email="command@ruralcare.gov.in",
            hashed_password=get_password_hash("command123"),
            full_name="Central Command Dispatcher",
            role=UserRole.COMMAND_CENTER,
            associated_entity_id=None
        ),
        User(
            username="admin",
            email="admin@ruralcare.gov.in",
            hashed_password=get_password_hash("admin123"),
            full_name="System Super Administrator",
            role=UserRole.ADMIN,
            associated_entity_id=None
        )
    ])

    db.add_all(all_users)
    db.commit()

    # 4. Seed Active Referral for Live Demonstration
    pat = Patient(
        id="pat-1001",
        name="Rajesh Kumar",
        age=54,
        gender="Male",
        contact_number="+91 98230 44112",
        medical_history="Hypertension, Severe Asthma"
    )
    db.add(pat)
    db.flush()

    ref = Referral(
        id="ref-1001",
        referral_code="REF-2026-1001",
        patient_id=pat.id,
        phc_id="phc-shirur-01",
        assigned_hospital_id=created_hospitals[0].id,
        assigned_ambulance_id=amb_1.id,
        status=ReferralStatus.ACCEPTED,
        emergency_type="Acute Respiratory Distress",
        priority="CRITICAL",
        symptoms="Patient has acute oxygen desaturation 82%, gasping, severe respiratory distress.",
        spo2=82,
        heart_rate=118,
        blood_pressure="90/60",
        notes="Stabilized with emergency oxygen at Shirur PHC. Tertiary ICU transfer dispatched."
    )
    db.add(ref)
    db.flush()

    req = ReferralRequirement(
        id="req-1001",
        referral_id=ref.id,
        requires_icu=True,
        requires_ventilator=True,
        requires_oxygen=True,
        requires_emergency_physician=True
    )
    db.add(req)
    db.commit()

    print(f"Kaggle Dataset Ingestion Complete! Populated {len(created_hospitals)} authentic hospitals with unique credentials.")
    db.close()

if __name__ == "__main__":
    import_real_kaggle_dataset()
