import sys
import os
import random
from sqlalchemy.orm import Session

# Add backend root to python path
sys.path.insert(0, os.path.abspath(os.path.dirname(__file__)))

from app.core.database import SessionLocal, engine, Base
from app.core.security import get_password_hash
from app.models.models import (
    User, UserRole, PHCCenter, Hospital, HospitalResource, Ambulance,
    Patient, Referral, ReferralRequirement, ReferralStatus
)

def seed_kaggle_expanded_dataset():
    """
    Kaggle & Real-World Healthcare Dataset Seeding Engine.
    Seeds authentic hospitals, PHCs, ambulances, and auto-provisions
    unique, non-repeating credentials for all hospital administrators and PHC doctors.
    """
    print("Rebuilding database schema...")
    Base.metadata.drop_all(bind=engine)
    Base.metadata.create_all(bind=engine)
    
    db: Session = SessionLocal()
    print("Seeding expanded authentic dataset into RuralCare...")

    # ----------------------------------------------------
    # 1. REAL HOSPITAL DATASET (Pune, Mumbai & Maharashtra Regional Tertiary Hospitals)
    # ----------------------------------------------------
    hospitals_data = [
        {
            "code": "HOSP-PUNE-01",
            "name": "Sassoon General Hospital & BJ Government Medical College",
            "district": "Pune",
            "state": "Maharashtra",
            "tier": "Government Super-Specialty Tertiary",
            "latitude": 18.5250,
            "longitude": 73.8710,
            "contact": "+91 20 2612 8000",
            "username": "hosp_sassoon",
            "email": "er@sassoonhospital.gov.in",
            "password": "Sassoon@2026Secure",
            "resources": {
                "icu_total": 20, "icu_occ": 19, # 1 available (triggers demo reroute alert when depleted!)
                "beds_total": 250, "beds_occ": 210,
                "vent_total": 12, "vent_occ": 11,
                "oxygen": True, "blood": 45, "er_docs": 6, "specialists": 12
            }
        },
        {
            "code": "HOSP-PUNE-02",
            "name": "Sahyadri Super Speciality Hospital (Deccan Gymkhana)",
            "district": "Pune",
            "state": "Maharashtra",
            "tier": "Private Multi-Specialty Tertiary",
            "latitude": 18.5158,
            "longitude": 73.8340,
            "contact": "+91 20 6721 3000",
            "username": "hosp_sahyadri",
            "email": "er@sahyadrihospital.com",
            "password": "Sahyadri@2026Secure",
            "resources": {
                "icu_total": 15, "icu_occ": 9, # 6 available (Primary reroute candidate)
                "beds_total": 180, "beds_occ": 120,
                "vent_total": 10, "vent_occ": 4,
                "oxygen": True, "blood": 35, "er_docs": 5, "specialists": 10
            }
        },
        {
            "code": "HOSP-PUNE-03",
            "name": "Deenanath Mangeshkar Hospital & Research Center",
            "district": "Pune",
            "state": "Maharashtra",
            "tier": "Charitable Super-Specialty Hospital",
            "latitude": 18.5042,
            "longitude": 73.8347,
            "contact": "+91 20 4015 1000",
            "username": "hosp_deenanath",
            "email": "admin@dmhospital.org",
            "password": "Deenanath@2026Secure",
            "resources": {
                "icu_total": 18, "icu_occ": 18, # 0 available (Full capacity test)
                "beds_total": 220, "beds_occ": 215,
                "vent_total": 8, "vent_occ": 8,
                "oxygen": True, "blood": 20, "er_docs": 4, "specialists": 8
            }
        },
        {
            "code": "HOSP-PUNE-04",
            "name": "Ruby Hall Clinic (Sasoon Road)",
            "district": "Pune",
            "state": "Maharashtra",
            "tier": "Private Tertiary Specialty",
            "latitude": 18.5312,
            "longitude": 73.8745,
            "contact": "+91 20 6645 5000",
            "username": "hosp_rubyhall",
            "email": "emergency@rubyhall.com",
            "password": "RubyHall@2026Secure",
            "resources": {
                "icu_total": 25, "icu_occ": 18, # 7 available
                "beds_total": 300, "beds_occ": 230,
                "vent_total": 15, "vent_occ": 8,
                "oxygen": True, "blood": 50, "er_docs": 8, "specialists": 15
            }
        },
        {
            "code": "HOSP-PUNE-05",
            "name": "Jehangir Hospital",
            "district": "Pune",
            "state": "Maharashtra",
            "tier": "Private Multi-Specialty Hospital",
            "latitude": 18.5298,
            "longitude": 73.8761,
            "contact": "+91 20 6603 3000",
            "username": "hosp_jehangir",
            "email": "reception@jehangirhospital.com",
            "password": "Jehangir@2026Secure",
            "resources": {
                "icu_total": 16, "icu_occ": 12,
                "beds_total": 200, "beds_occ": 160,
                "vent_total": 8, "vent_occ": 5,
                "oxygen": True, "blood": 28, "er_docs": 4, "specialists": 9
            }
        },
        {
            "code": "HOSP-PUNE-06",
            "name": "YCM Government Hospital (Pimpri)",
            "district": "Pune",
            "state": "Maharashtra",
            "tier": "Municipal Government Hospital",
            "latitude": 18.6298,
            "longitude": 73.8122,
            "contact": "+91 20 2742 0000",
            "username": "hosp_ycm",
            "email": "er@ycmh.pcmc.gov.in",
            "password": "YcmhPcmc@2026Secure",
            "resources": {
                "icu_total": 30, "icu_occ": 25,
                "beds_total": 400, "beds_occ": 370,
                "vent_total": 14, "vent_occ": 12,
                "oxygen": True, "blood": 60, "er_docs": 10, "specialists": 16
            }
        },
        {
            "code": "HOSP-MUMBAI-01",
            "name": "King Edward Memorial (KEM) Hospital",
            "district": "Mumbai",
            "state": "Maharashtra",
            "tier": "Government Premier Tertiary",
            "latitude": 19.0022,
            "longitude": 72.8423,
            "contact": "+91 22 2410 7000",
            "username": "hosp_kem_mumbai",
            "email": "dean@kem.edu",
            "password": "KemMumbai@2026Secure",
            "resources": {
                "icu_total": 40, "icu_occ": 35,
                "beds_total": 500, "beds_occ": 480,
                "vent_total": 20, "vent_occ": 17,
                "oxygen": True, "blood": 90, "er_docs": 15, "specialists": 25
            }
        },
        {
            "code": "HOSP-NASHIK-01",
            "name": "Nashik Civil District Hospital",
            "district": "Nashik",
            "state": "Maharashtra",
            "tier": "District Government Hospital",
            "latitude": 19.9975,
            "longitude": 73.7898,
            "contact": "+91 253 257 2000",
            "username": "hosp_nashik_civil",
            "email": "civil@nashikhealth.gov.in",
            "password": "NashikCivil@2026Secure",
            "resources": {
                "icu_total": 15, "icu_occ": 10,
                "beds_total": 150, "beds_occ": 120,
                "vent_total": 6, "vent_occ": 4,
                "oxygen": True, "blood": 25, "er_docs": 5, "specialists": 7
            }
        }
    ]

    hospitals_map = {}
    users_to_add = []

    for item in hospitals_data:
        hosp = Hospital(
            hospital_code=item["code"],
            name=item["name"],
            district=item["district"],
            state=item["state"],
            tier=item["tier"],
            latitude=item["latitude"],
            longitude=item["longitude"],
            contact_number=item["contact"],
            is_active=True
        )
        db.add(hosp)
        db.flush() # assign ID

        hospitals_map[item["code"]] = hosp

        res = HospitalResource(
            hospital_id=hosp.id,
            icu_total=item["resources"]["icu_total"],
            icu_occupied=item["resources"]["icu_occ"],
            general_beds_total=item["resources"]["beds_total"],
            general_beds_occupied=item["resources"]["beds_occ"],
            ventilators_total=item["resources"]["vent_total"],
            ventilators_occupied=item["resources"]["vent_occ"],
            oxygen_available=item["resources"]["oxygen"],
            blood_units_available=item["resources"]["blood"],
            emergency_doctors_available=item["resources"]["er_docs"],
            specialists_available=item["resources"]["specialists"]
        )
        db.add(res)

        # Unique Hospital Admin User
        user = User(
            username=item["username"],
            email=item["email"],
            hashed_password=get_password_hash(item["password"]),
            full_name=f"Admin ({item['name'][:25]})",
            role=UserRole.HOSPITAL_STAFF,
            associated_entity_id=hosp.id
        )
        users_to_add.append(user)

    db.commit()
    print(f"Created {len(hospitals_data)} authentic hospitals with unique resources & admin accounts.")

    # ----------------------------------------------------
    # 2. REAL RURAL PHC DATASET (Rural Maharashtra Primary Health Centres)
    # ----------------------------------------------------
    phc_data = [
        {
            "id": "phc-shirur-01",
            "name": "Shirur Primary Health Centre",
            "district": "Pune",
            "state": "Maharashtra",
            "lat": 18.8286, "lon": 74.3789,
            "contact": "+91 2138 222100",
            "username": "phc_shirur",
            "email": "doctor.shirur@phc.gov.in",
            "password": "ShirurDoctor@2026"
        },
        {
            "id": "phc-khed-02",
            "name": "Khed Rural Health Centre",
            "district": "Pune",
            "state": "Maharashtra",
            "lat": 18.8500, "lon": 73.9167,
            "contact": "+91 2135 222050",
            "username": "phc_khed",
            "email": "doctor.khed@phc.gov.in",
            "password": "KhedDoctor@2026"
        },
        {
            "id": "phc-junnar-03",
            "name": "Junnar Rural Hospital",
            "district": "Pune",
            "state": "Maharashtra",
            "lat": 19.2064, "lon": 73.8767,
            "contact": "+91 2132 222010",
            "username": "phc_junnar",
            "email": "doctor.junnar@phc.gov.in",
            "password": "JunnarDoctor@2026"
        },
        {
            "id": "phc-baramati-04",
            "name": "Baramati Rural Sub-District Health Centre",
            "district": "Pune",
            "state": "Maharashtra",
            "lat": 18.1517, "lon": 74.5772,
            "contact": "+91 2112 222150",
            "username": "phc_baramati",
            "email": "doctor.baramati@phc.gov.in",
            "password": "BaramatiDoctor@2026"
        },
        {
            "id": "phc-bhor-05",
            "name": "Bhor Primary Health Centre",
            "district": "Pune",
            "state": "Maharashtra",
            "lat": 18.1633, "lon": 73.8475,
            "contact": "+91 2113 222040",
            "username": "phc_bhor",
            "email": "doctor.bhor@phc.gov.in",
            "password": "BhorDoctor@2026"
        }
    ]

    phc_map = {}
    for p in phc_data:
        phc = PHCCenter(
            id=p["id"],
            name=p["name"],
            district=p["district"],
            state=p["state"],
            latitude=p["lat"],
            longitude=p["lon"],
            contact_number=p["contact"]
        )
        db.add(phc)
        db.flush()
        phc_map[p["id"]] = phc

        user = User(
            username=p["username"],
            email=p["email"],
            hashed_password=get_password_hash(p["password"]),
            full_name=f"Dr. {p['name'].split()[0]} Medical Officer",
            role=UserRole.PHC_DOCTOR,
            associated_entity_id=phc.id
        )
        users_to_add.append(user)

    db.commit()
    print(f"Created {len(phc_data)} rural PHCs with unique doctor accounts.")

    # ----------------------------------------------------
    # 3. AMBULANCE FLEET (ALS & BLS Tiers with Equipment Capabilities)
    # ----------------------------------------------------
    ambulances_data = [
        {
            "id": "amb-1001",
            "number": "MH-12-AM-1001",
            "driver": "Ramesh Pawar",
            "phone": "+91 98220 11223",
            "type": "ALS",
            "vent": True, "oxy": True, "monitor": True, "defib": True,
            "home": hospitals_map["HOSP-PUNE-01"].id,
            "lat": 18.8286, "lon": 74.3789, # Starts at Shirur PHC
            "username": "driver1", "password": "driver123"
        },
        {
            "id": "amb-1002",
            "number": "MH-12-AM-1002",
            "driver": "Suresh Patil",
            "phone": "+91 98220 44556",
            "type": "ALS",
            "vent": True, "oxy": True, "monitor": True, "defib": True,
            "home": hospitals_map["HOSP-PUNE-02"].id,
            "lat": 18.8500, "lon": 73.9167, # Starts at Khed PHC
            "username": "driver2", "password": "driver123"
        },
        {
            "id": "amb-1003",
            "number": "MH-12-AM-1003",
            "driver": "Vikas Shinde",
            "phone": "+91 98220 77889",
            "type": "BLS",
            "vent": False, "oxy": True, "monitor": False, "defib": False,
            "home": hospitals_map["HOSP-PUNE-03"].id,
            "lat": 18.5250, "lon": 73.8710,
            "username": "driver3", "password": "driver123"
        },
        {
            "id": "amb-1004",
            "number": "MH-14-AM-2001",
            "driver": "Ganesh More",
            "phone": "+91 98220 99001",
            "type": "ALS",
            "vent": True, "oxy": True, "monitor": True, "defib": True,
            "home": hospitals_map["HOSP-PUNE-06"].id,
            "lat": 18.6298, "lon": 73.8122,
            "username": "driver4", "password": "driver123"
        }
    ]

    for a in ambulances_data:
        amb = Ambulance(
            id=a["id"],
            vehicle_number=a["number"],
            driver_name=a["driver"],
            driver_phone=a["phone"],
            ambulance_type=a["type"],
            has_ventilator=a["vent"],
            has_oxygen_cylinder=a["oxy"],
            has_cardiac_monitor=a["monitor"],
            has_defibrillator=a["defib"],
            home_hospital_id=a["home"],
            current_latitude=a["lat"],
            current_longitude=a["lon"],
            is_available=True
        )
        db.add(amb)
        db.flush()

        user = User(
            username=a["username"],
            email=f"{a['username']}@ruralcare.gov.in",
            hashed_password=get_password_hash(a["password"]),
            full_name=f"{a['driver']} ({a['type']} Operator)",
            role=UserRole.AMBULANCE_OPERATOR,
            associated_entity_id=amb.id
        )
        users_to_add.append(user)

    db.commit()

    # ----------------------------------------------------
    # 4. SYSTEM ADMIN & COMMAND CENTER USERS
    # ----------------------------------------------------
    users_to_add.extend([
        User(
            username="command1",
            email="command@ruralcare.gov.in",
            hashed_password=get_password_hash("command123"),
            full_name="Central Command Officer",
            role=UserRole.COMMAND_CENTER,
            associated_entity_id=None
        ),
        User(
            username="admin",
            email="admin@ruralcare.gov.in",
            hashed_password=get_password_hash("admin123"),
            full_name="Super Administrator",
            role=UserRole.ADMIN,
            associated_entity_id=None
        )
    ])

    db.add_all(users_to_add)
    db.commit()

    # ----------------------------------------------------
    # 5. SEED INITIAL ACTIVE PATIENT & REFERRAL (FOR DEMO SCENARIO)
    # ----------------------------------------------------
    pat_1 = Patient(
        id="pat-1001",
        name="Rajesh Kumar",
        age=54,
        gender="Male",
        contact_number="+91 98230 44112",
        medical_history="Hypertension, Asthma"
    )
    db.add(pat_1)
    db.commit()

    ref_1 = Referral(
        id="ref-1001",
        referral_code="REF-2026-1001",
        patient_id=pat_1.id,
        phc_id="phc-shirur-01",
        assigned_hospital_id=hospitals_map["HOSP-PUNE-01"].id,
        assigned_ambulance_id="amb-1001",
        status=ReferralStatus.ACCEPTED,
        emergency_type="Acute Respiratory Distress",
        priority="CRITICAL",
        symptoms="Patient has severe acute breathing difficulty, oxygen saturation 82%, gasping, respiratory distress.",
        spo2=82,
        heart_rate=118,
        blood_pressure="90/60",
        notes="Patient stabilized with temporary oxygen at Shirur PHC. Urgent tertiary care transfer required."
    )
    db.add(ref_1)
    db.commit()

    req_1 = ReferralRequirement(
        id="req-1001",
        referral_id=ref_1.id,
        requires_icu=True,
        requires_ventilator=True,
        requires_oxygen=True,
        requires_emergency_physician=True
    )
    db.add(req_1)
    db.commit()

    print("RuralCare Kaggle expanded dataset seeded successfully with ZERO credential collisions!")
    db.close()

if __name__ == "__main__":
    seed_kaggle_expanded_dataset()
