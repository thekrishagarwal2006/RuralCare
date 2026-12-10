import csv
import os
import sys
import random
from sqlalchemy.orm import Session

sys.path.insert(0, os.path.abspath(os.path.dirname(__file__)))

from app.core.database import SessionLocal, engine, Base, ensure_schema_updates
from app.core.security import get_password_hash
from app.models.models import (
    User,
    UserRole,
    PHCCenter,
    Hospital,
    HospitalResource,
    HospitalResourceEvent,
    Ambulance,
    AmbulanceLocation,
    Patient,
    Referral,
    ReferralRequirement,
    ReroutingDecision,
    ReferralEvent,
)


def ingest_verified_pune_data():
    """
    Populate RuralCare with verified real-world Pune hospitals & PHCs geocoded via OpenStreetMap.
    Zero synthetic coordinate jitter and zero out-of-region entries.
    Designed hierarchically by State -> District -> City so India-wide expansion is seamless.
    """
    Base.metadata.create_all(bind=engine)
    ensure_schema_updates()
    db: Session = SessionLocal()

    hosp_csv = os.path.join(os.path.dirname(__file__), "..", "database", "pune_hospitals_verified.csv")
    phc_csv = os.path.join(os.path.dirname(__file__), "..", "database", "pune_phcs_verified.csv")

    if not os.path.exists(hosp_csv) or not os.path.exists(phc_csv):
        raise FileNotFoundError("Verified Pune CSV files not found in database/")

    # Clean existing seed safely in dependency order
    try:
        db.query(ReferralEvent).delete()
        db.query(ReroutingDecision).delete()
        db.query(ReferralRequirement).delete()
        db.query(Referral).delete()
        db.query(Patient).delete()
        db.query(HospitalResourceEvent).delete()
        db.query(AmbulanceLocation).delete()
        db.query(Ambulance).delete()
        db.query(HospitalResource).delete()
        db.query(Hospital).delete()
        db.query(PHCCenter).delete()
        db.query(User).delete()
        db.commit()
    except Exception:
        db.rollback()
        raise

    random.seed(42)
    all_users = []
    created_hospitals = []

    with open(hosp_csv, "r", encoding="utf-8") as f:
        rows = list(csv.DictReader(f))

    for idx, row in enumerate(rows, start=1):
        name = row["name"].strip()
        state = row["state"].strip()
        district = row["district"].strip()
        city = row["city"].strip()
        suburb = row["suburb"].strip()
        pincode = row["pincode"].strip()
        tier = row["tier"].strip()
        icu_total = int(row["icu_total"])
        vent_total = int(row["ventilators_total"])
        lat = float(row["latitude"])
        lon = float(row["longitude"])
        osm_id = row["osm_id"].strip()

        clean_city = city.upper().replace(" ", "").replace("-", "")[:4]
        hosp_code = f"HOSP-MH-{clean_city}-{idx:02d}"

        first_word = "".join(c for c in name.lower().split()[0] if c.isalnum()) or f"h{idx}"
        username = f"hosp_{first_word}_{idx}"
        password = f"{first_word.capitalize()}@2026Secure"
        email = f"{username}@ruralcare.gov.in"

        hospital = Hospital(
            hospital_code=hosp_code,
            osm_id=osm_id,
            name=name,
            city=city,
            district=district,
            state=state,
            address=f"{suburb}, {city}, {state}",
            pincode=pincode,
            tier=tier,
            latitude=lat,
            longitude=lon,
            contact_number=f"+91 20 {2600 + idx:04d} {1000 + idx:04d}",
            is_active=True,
            is_demo=False,
        )
        db.add(hospital)
        db.flush()
        created_hospitals.append(hospital)

        # Realistic initial ICU/bed profile (Sassoon kept with 2 available ICU beds for live intake)
        icu_occ = max(1, icu_total - (2 if idx == 1 else random.randint(2, 6)))
        general_total = 220 if "Multi-Specialty" in tier else 90
        general_occ = int(general_total * 0.72)
        vent_occ = max(1, vent_total - random.randint(2, 5))

        res = HospitalResource(
            hospital_id=hospital.id,
            icu_total=icu_total,
            icu_occupied=icu_occ,
            icu_reserved=0,
            general_beds_total=general_total,
            general_beds_occupied=general_occ,
            ventilators_total=vent_total,
            ventilators_occupied=vent_occ,
            ventilators_reserved=0,
            oxygen_available=True,
            blood_units_available=random.randint(20, 65),
            emergency_doctors_available=random.randint(3, 10),
            specialists_available=random.randint(4, 16),
        )
        db.add(res)

        all_users.append(
            User(
                username=username,
                email=email,
                hashed_password=get_password_hash(password),
                full_name=f"{name[:35]} ER Admin",
                role=UserRole.HOSPITAL_STAFF,
                associated_entity_id=hospital.id,
            )
        )

    # Seed Verified Pune PHCs
    phc_id_map = [
        ("phc-shirur-01", "phc_shirur", "ShirurDoctor@2026"),
        ("phc-khed-02", "phc_khed", "KhedDoctor@2026"),
        ("phc-junnar-03", "phc_junnar", "JunnarDoctor@2026"),
        ("phc-baramati-04", "phc_baramati", "BaramatiDoctor@2026"),
        ("phc-bhor-05", "phc_bhor", "BhorDoctor@2026"),
        ("phc-saswad-06", "phc_saswad", "SaswadDoctor@2026"),
    ]
    created_phcs = []
    with open(phc_csv, "r", encoding="utf-8") as f:
        phc_rows = list(csv.DictReader(f))

    for i, prow in enumerate(phc_rows):
        pid, puser, ppass = phc_id_map[i] if i < len(phc_id_map) else (None, f"phc_pune_{i+1}", f"PhcPune@{i+1}2026")
        phc = PHCCenter(
            id=pid,
            name=prow["name"].strip(),
            city=prow["city"].strip(),
            district=prow["district"].strip(),
            state=prow["state"].strip(),
            latitude=float(prow["latitude"]),
            longitude=float(prow["longitude"]),
            contact_number=prow["contact_number"].strip(),
        )
        db.add(phc)
        db.flush()
        created_phcs.append(phc)

        all_users.append(
            User(
                username=puser,
                email=f"{puser}@phc.maharashtra.gov.in",
                hashed_password=get_password_hash(ppass),
                full_name=f"Dr. Medical Officer ({prow['city'].strip()})",
                role=UserRole.PHC_DOCTOR,
                associated_entity_id=phc.id,
            )
        )

    # Seed Fleet Ambulances from verified CSV (or fallback to 3 core units)
    amb_csv = os.path.join(os.path.dirname(__file__), "..", "database", "pune_ambulances_verified.csv")
    hosp_by_name = {h.name.strip().lower(): h for h in created_hospitals}
    sassoon = created_hospitals[0]
    created_ambulances = []

    if os.path.exists(amb_csv):
        with open(amb_csv, "r", encoding="utf-8") as f:
            amb_rows = list(csv.DictReader(f))
        for arow in amb_rows:
            home_hosp = hosp_by_name.get((arow.get("home_hospital_name") or "").strip().lower(), sassoon)
            amb_obj = Ambulance(
                id=(arow.get("id") or "").strip() or None,
                vehicle_number=arow["vehicle_number"].strip(),
                driver_name=arow["driver_name"].strip(),
                driver_phone=arow["driver_phone"].strip(),
                ambulance_type=(arow.get("ambulance_type") or "ALS").strip(),
                has_ventilator=str(arow.get("has_ventilator", "true")).lower() == "true",
                has_oxygen_cylinder=str(arow.get("has_oxygen_cylinder", "true")).lower() == "true",
                has_cardiac_monitor=str(arow.get("has_cardiac_monitor", "true")).lower() == "true",
                has_defibrillator=str(arow.get("has_defibrillator", "true")).lower() == "true",
                home_hospital_id=home_hosp.id,
                current_latitude=float(arow["latitude"]),
                current_longitude=float(arow["longitude"]),
                connection_status="OFFLINE",
                is_available=True,
            )
            db.add(amb_obj)
            db.flush()
            created_ambulances.append(amb_obj)

            uname = (arow.get("username") or f"driver{len(created_ambulances)}").strip()
            all_users.append(
                User(
                    username=uname,
                    email=f"{uname}@ruralcare.gov.in",
                    hashed_password=get_password_hash("driver123"),
                    full_name=f"{amb_obj.driver_name} ({amb_obj.ambulance_type} Driver)",
                    role=UserRole.AMBULANCE_OPERATOR,
                    associated_entity_id=amb_obj.id,
                )
            )
    else:
        ycm_or_hosp2 = created_hospitals[min(14, len(created_hospitals) - 1)]
        shirur_phc = created_phcs[0]
        for aid, veh, dname, dphone, atype, vent, h_obj, lat, lon, uname in [
            ("amb-1001", "MH-12-AM-1001", "Ramesh Pawar", "+91 98220 11223", "ALS", True, sassoon, sassoon.latitude, sassoon.longitude, "driver1"),
            ("amb-1002", "MH-12-AM-1002", "Suresh Patil", "+91 98220 44556", "ALS", True, ycm_or_hosp2, ycm_or_hosp2.latitude, ycm_or_hosp2.longitude, "driver2"),
            ("amb-1003", "MH-12-AM-1003", "Vijay Shinde", "+91 98220 77889", "BLS", False, sassoon, shirur_phc.latitude, shirur_phc.longitude, "driver3"),
        ]:
            amb_obj = Ambulance(
                id=aid,
                vehicle_number=veh,
                driver_name=dname,
                driver_phone=dphone,
                ambulance_type=atype,
                has_ventilator=vent,
                has_oxygen_cylinder=True,
                has_cardiac_monitor=True,
                has_defibrillator=True,
                home_hospital_id=h_obj.id,
                current_latitude=lat,
                current_longitude=lon,
                connection_status="OFFLINE",
                is_available=True,
            )
            db.add(amb_obj)
            db.flush()
            created_ambulances.append(amb_obj)
            all_users.append(
                User(
                    username=uname,
                    email=f"{uname}@ruralcare.gov.in",
                    hashed_password=get_password_hash("driver123"),
                    full_name=f"{dname} ({atype} Driver)",
                    role=UserRole.AMBULANCE_OPERATOR,
                    associated_entity_id=amb_obj.id,
                )
            )

    all_users.extend([
        User(
            username="command1",
            email="command@ruralcare.gov.in",
            hashed_password=get_password_hash("command123"),
            full_name="Pune District Command Dispatcher",
            role=UserRole.COMMAND_CENTER,
            associated_entity_id=None,
        ),
        User(
            username="admin",
            email="admin@ruralcare.gov.in",
            hashed_password=get_password_hash("admin123"),
            full_name="National System Administrator",
            role=UserRole.ADMIN,
            associated_entity_id=None,
        ),
    ])

    db.add_all(all_users)
    db.commit()
    print(
        f"Successfully ingested {len(created_hospitals)} real Pune hospitals, "
        f"{len(created_phcs)} real Pune PHCs, {len(created_ambulances)} ambulances, and {len(all_users)} users."
    )


def sync_verified_pune_dataset_to_db():
    """
    Non-destructive additive sync: adds any missing verified hospitals and fleet ambulances
    from database/*.csv into the live DB without wiping existing referrals, users, or logs.
    """
    db: Session = SessionLocal()
    try:
        hosp_csv = os.path.join(os.path.dirname(__file__), "..", "database", "pune_hospitals_verified.csv")
        phc_csv = os.path.join(os.path.dirname(__file__), "..", "database", "pune_phcs_verified.csv")
        amb_csv = os.path.join(os.path.dirname(__file__), "..", "database", "pune_ambulances_verified.csv")

        existing_hospitals = db.query(Hospital).all()
        existing_osm = {h.osm_id.strip() for h in existing_hospitals if h.osm_id}
        existing_names = {h.name.strip().lower(): h for h in existing_hospitals}
        existing_codes = {h.hospital_code for h in existing_hospitals if h.hospital_code}
        existing_usernames = {u.username for u in db.query(User).all()}

        # 0. Sync missing PHCs
        added_phcs = 0
        if os.path.exists(phc_csv):
            phc_id_map = [
                ("phc-shirur-01", "phc_shirur", "ShirurDoctor@2026"),
                ("phc-khed-02", "phc_khed", "KhedDoctor@2026"),
                ("phc-junnar-03", "phc_junnar", "JunnarDoctor@2026"),
                ("phc-baramati-04", "phc_baramati", "BaramatiDoctor@2026"),
                ("phc-bhor-05", "phc_bhor", "BhorDoctor@2026"),
                ("phc-saswad-06", "phc_saswad", "SaswadDoctor@2026"),
            ]
            existing_phcs = db.query(PHCCenter).all()
            existing_phc_names = {p.name.strip().lower() for p in existing_phcs}
            existing_phcs_by_id = {p.id: p for p in existing_phcs}

            with open(phc_csv, "r", encoding="utf-8") as f:
                phc_rows = list(csv.DictReader(f))
            for i, prow in enumerate(phc_rows):
                pname = prow["name"].strip()
                pid, puser, ppass = phc_id_map[i] if i < len(phc_id_map) else (f"phc-mh-{i+1:02d}", f"phc_pune_{i+1}", f"PhcPune@{i+1}2026")
                if pid in existing_phcs_by_id:
                    existing_p = existing_phcs_by_id[pid]
                    if i >= 26 and existing_p.name != pname:
                        existing_p.name = pname
                        existing_p.city = prow["city"].strip()
                        existing_p.latitude = float(prow["latitude"])
                        existing_p.longitude = float(prow["longitude"])
                        existing_p.contact_number = prow["contact_number"].strip()
                        added_phcs += 1
                    continue
                if pname.lower() in existing_phc_names:
                    continue
                phc = PHCCenter(
                    id=pid,
                    name=pname,
                    city=prow["city"].strip(),
                    district=prow["district"].strip(),
                    state=prow["state"].strip(),
                    latitude=float(prow["latitude"]),
                    longitude=float(prow["longitude"]),
                    contact_number=prow["contact_number"].strip(),
                )
                db.add(phc)
                db.flush()
                existing_phc_names.add(pname.lower())
                existing_phcs_by_id[phc.id] = phc

                uname = puser
                suffix = 1
                while uname in existing_usernames:
                    uname = f"{puser}_{suffix}"
                    suffix += 1
                db.add(
                    User(
                        username=uname,
                        email=f"{uname}@phc.maharashtra.gov.in",
                        hashed_password=get_password_hash(ppass),
                        full_name=f"Dr. Medical Officer ({prow['city'].strip()})",
                        role=UserRole.PHC_DOCTOR,
                        associated_entity_id=phc.id,
                    )
                )
                existing_usernames.add(uname)
                added_phcs += 1

        added_hosps = 0
        if os.path.exists(hosp_csv):
            random.seed(42)
            with open(hosp_csv, "r", encoding="utf-8") as f:
                rows = list(csv.DictReader(f))
            for idx, row in enumerate(rows, start=1):
                name = row["name"].strip()
                osm_id = row["osm_id"].strip()
                if osm_id in existing_osm or name.lower() in existing_names:
                    continue

                state = row["state"].strip()
                district = row["district"].strip()
                city = row["city"].strip()
                suburb = row["suburb"].strip()
                pincode = row["pincode"].strip()
                tier = row["tier"].strip()
                icu_total = int(row["icu_total"])
                vent_total = int(row["ventilators_total"])
                lat = float(row["latitude"])
                lon = float(row["longitude"])

                clean_city = city.upper().replace(" ", "").replace("-", "")[:4]
                code_num = idx
                hosp_code = f"HOSP-MH-{clean_city}-{code_num:02d}"
                while hosp_code in existing_codes:
                    code_num += 1
                    hosp_code = f"HOSP-MH-{clean_city}-{code_num:02d}"
                existing_codes.add(hosp_code)
                first_word = "".join(c for c in name.lower().split()[0] if c.isalnum()) or f"h{idx}"
                username = f"hosp_{first_word}_{idx}"
                suffix = 1
                while username in existing_usernames:
                    username = f"hosp_{first_word}_{idx}_{suffix}"
                    suffix += 1
                password = f"{first_word.capitalize()}@2026Secure"

                hospital = Hospital(
                    hospital_code=hosp_code,
                    osm_id=osm_id,
                    name=name,
                    city=city,
                    district=district,
                    state=state,
                    address=f"{suburb}, {city}, {state}",
                    pincode=pincode,
                    tier=tier,
                    latitude=lat,
                    longitude=lon,
                    contact_number=f"+91 20 {2600 + idx:04d} {1000 + idx:04d}",
                    is_active=True,
                    is_demo=False,
                )
                db.add(hospital)
                db.flush()

                icu_occ = max(1, icu_total - random.randint(2, 6))
                general_total = 220 if "Multi-Specialty" in tier else 90
                general_occ = int(general_total * 0.72)
                vent_occ = max(1, vent_total - random.randint(2, 5))

                db.add(
                    HospitalResource(
                        hospital_id=hospital.id,
                        icu_total=icu_total,
                        icu_occupied=icu_occ,
                        icu_reserved=0,
                        general_beds_total=general_total,
                        general_beds_occupied=general_occ,
                        ventilators_total=vent_total,
                        ventilators_occupied=vent_occ,
                        ventilators_reserved=0,
                        oxygen_available=True,
                        blood_units_available=random.randint(20, 65),
                        emergency_doctors_available=random.randint(3, 10),
                        specialists_available=random.randint(4, 16),
                    )
                )
                db.add(
                    User(
                        username=username,
                        email=f"{username}@ruralcare.gov.in",
                        hashed_password=get_password_hash(password),
                        full_name=f"{name[:35]} ER Admin",
                        role=UserRole.HOSPITAL_STAFF,
                        associated_entity_id=hospital.id,
                    )
                )
                existing_osm.add(osm_id)
                existing_names[name.lower()] = hospital
                existing_usernames.add(username)
                added_hosps += 1

        added_ambs = 0
        if os.path.exists(amb_csv):
            existing_ambs = db.query(Ambulance).all()
            existing_amb_ids = {a.id for a in existing_ambs}
            existing_vehicles = {a.vehicle_number.strip().upper() for a in existing_ambs}
            default_hosp = next(iter(existing_names.values()), None)

            with open(amb_csv, "r", encoding="utf-8") as f:
                amb_rows = list(csv.DictReader(f))
            for idx, arow in enumerate(amb_rows, start=1):
                aid = (arow.get("id") or "").strip() or None
                veh = arow["vehicle_number"].strip().upper()
                if (aid and aid in existing_amb_ids) or veh in existing_vehicles:
                    continue

                home_hosp = existing_names.get((arow.get("home_hospital_name") or "").strip().lower(), default_hosp)
                amb_obj = Ambulance(
                    id=aid,
                    vehicle_number=veh,
                    driver_name=arow["driver_name"].strip(),
                    driver_phone=arow["driver_phone"].strip(),
                    ambulance_type=(arow.get("ambulance_type") or "ALS").strip(),
                    has_ventilator=str(arow.get("has_ventilator", "true")).lower() == "true",
                    has_oxygen_cylinder=str(arow.get("has_oxygen_cylinder", "true")).lower() == "true",
                    has_cardiac_monitor=str(arow.get("has_cardiac_monitor", "true")).lower() == "true",
                    has_defibrillator=str(arow.get("has_defibrillator", "true")).lower() == "true",
                    home_hospital_id=home_hosp.id if home_hosp else None,
                    current_latitude=float(arow["latitude"]),
                    current_longitude=float(arow["longitude"]),
                    connection_status="OFFLINE",
                    is_available=True,
                )
                db.add(amb_obj)
                db.flush()
                if aid:
                    existing_amb_ids.add(aid)
                existing_vehicles.add(veh)

                uname = (arow.get("username") or f"driver{idx}").strip()
                suffix = 1
                while uname in existing_usernames:
                    uname = f"driver{idx}_{suffix}"
                    suffix += 1
                db.add(
                    User(
                        username=uname,
                        email=f"{uname}@ruralcare.gov.in",
                        hashed_password=get_password_hash("driver123"),
                        full_name=f"{amb_obj.driver_name} ({amb_obj.ambulance_type} Driver)",
                        role=UserRole.AMBULANCE_OPERATOR,
                        associated_entity_id=amb_obj.id,
                    )
                )
                existing_usernames.add(uname)
                added_ambs += 1

        if added_phcs or added_hosps or added_ambs:
            db.commit()
            print(f"Synced dataset cleanly: +{added_phcs} PHCs, +{added_hosps} hospitals, +{added_ambs} ambulances.")
        return added_hosps, added_ambs
    finally:
        db.close()


def export_credentials_sheet():
    """Generate docs/CREDENTIALS_DIRECTORY.csv and docs/CREDENTIALS_DIRECTORY.md for all seeded accounts."""
    root_dir = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
    hosp_csv = os.path.join(root_dir, "database", "pune_hospitals_verified.csv")
    phc_csv = os.path.join(root_dir, "database", "pune_phcs_verified.csv")
    amb_csv = os.path.join(root_dir, "database", "pune_ambulances_verified.csv")
    out_csv = os.path.join(root_dir, "docs", "CREDENTIALS_DIRECTORY.csv")
    out_md = os.path.join(root_dir, "docs", "CREDENTIALS_DIRECTORY.md")

    rows = [
        {"role": "ADMIN", "username": "admin", "password": "admin123", "facility_or_unit": "System Administration & Registry", "city": "Pune", "district": "Pune"},
        {"role": "COMMAND_CENTER", "username": "command1", "password": "command123", "facility_or_unit": "Pune District Emergency Control", "city": "Pune", "district": "Pune"},
    ]

    phc_id_map = [
        ("phc_shirur", "ShirurDoctor@2026"),
        ("phc_khed", "KhedDoctor@2026"),
        ("phc_junnar", "JunnarDoctor@2026"),
        ("phc_baramati", "BaramatiDoctor@2026"),
        ("phc_bhor", "BhorDoctor@2026"),
        ("phc_saswad", "SaswadDoctor@2026"),
    ]
    if os.path.exists(phc_csv):
        with open(phc_csv, "r", encoding="utf-8") as f:
            for i, prow in enumerate(csv.DictReader(f)):
                u, p = phc_id_map[i] if i < len(phc_id_map) else (f"phc_pune_{i+1}", f"PhcPune@{i+1}2026")
                rows.append({
                    "role": "PHC_DOCTOR",
                    "username": u,
                    "password": p,
                    "facility_or_unit": prow["name"].strip(),
                    "city": prow["city"].strip(),
                    "district": prow["district"].strip(),
                })

    if os.path.exists(amb_csv):
        with open(amb_csv, "r", encoding="utf-8") as f:
            for i, arow in enumerate(csv.DictReader(f), start=1):
                u = (arow.get("username") or f"driver{i}").strip()
                rows.append({
                    "role": "AMBULANCE_OPERATOR",
                    "username": u,
                    "password": "driver123",
                    "facility_or_unit": f"{arow['vehicle_number'].strip()} ({arow['driver_name'].strip()} - {arow.get('ambulance_type', 'ALS')})",
                    "city": arow.get("home_hospital_name", "").strip(),
                    "district": "Maharashtra",
                })

    if os.path.exists(hosp_csv):
        with open(hosp_csv, "r", encoding="utf-8") as f:
            for idx, hrow in enumerate(csv.DictReader(f), start=1):
                name = hrow["name"].strip()
                first_word = "".join(c for c in name.lower().split()[0] if c.isalnum()) or f"h{idx}"
                u = f"hosp_{first_word}_{idx}"
                p = f"{first_word.capitalize()}@2026Secure"
                rows.append({
                    "role": "HOSPITAL_STAFF",
                    "username": u,
                    "password": p,
                    "facility_or_unit": name,
                    "city": hrow["city"].strip(),
                    "district": hrow["district"].strip(),
                })

    with open(out_csv, "w", encoding="utf-8", newline="") as f:
        w = csv.DictWriter(f, fieldnames=["role", "username", "password", "facility_or_unit", "city", "district"])
        w.writeheader()
        w.writerows(rows)

    with open(out_md, "w", encoding="utf-8") as f:
        f.write("# RuralCare — Complete Login Credentials Sheet\n\n")
        f.write(f"Total provisioned accounts: **{len(rows)}** (Admin, Command Center, 26 PHCs, 50 Ambulances, 150 Hospitals).\n\n")
        f.write("| Role | Username | Password | Facility / Unit | City | District |\n")
        f.write("|---|---|---|---|---|---|\n")
        for r in rows:
            f.write(f"| `{r['role']}` | `{r['username']}` | `{r['password']}` | {r['facility_or_unit']} | {r['city']} | {r['district']} |\n")

    return len(rows)


if __name__ == "__main__":
    ingest_verified_pune_data()
