import os
import sys
import time
import json
import asyncio
from datetime import datetime, timedelta
import pytest
from fastapi.testclient import TestClient

# Point DATABASE_URL to an isolated temporary test database before importing app modules
TEST_DB_PATH = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "test_e2e_ruralcare.db"))
if os.path.exists(TEST_DB_PATH):
    os.remove(TEST_DB_PATH)

os.environ["DATABASE_URL"] = f"sqlite:///{TEST_DB_PATH}"
os.environ["REDIS_URL"] = "redis://127.0.0.1:6399/0"  # Non-listening port so in-memory WS path runs cleanly

BACKEND_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
if BACKEND_DIR not in sys.path:
    sys.path.insert(0, BACKEND_DIR)

from app.main import app  # noqa: E402
from app.core.database import Base, engine, SessionLocal, ensure_schema_updates  # noqa: E402
from app.core.security import get_password_hash  # noqa: E402
from app.models.models import (  # noqa: E402
    User,
    UserRole,
    PHCCenter,
    Hospital,
    HospitalResource,
    Ambulance,
    AmbulanceLocation,
    Referral,
    ReferralRequirement,
    ReroutingDecision,
    ReferralEvent,
    ReferralStatus,
)


def seed_test_world():
    Base.metadata.drop_all(bind=engine)
    Base.metadata.create_all(bind=engine)
    ensure_schema_updates()

    db = SessionLocal()
    try:
        phc1 = PHCCenter(
            id="phc-1",
            name="Shirur Rural PHC",
            district="Pune",
            state="Maharashtra",
            latitude=18.8286,
            longitude=74.3789,
            contact_number="+91 2138 222100",
        )
        hosp1 = Hospital(
            id="hosp-1",
            hospital_code="HOSP-PUNE-01",
            name="Sassoon Primary Tertiary",
            district="Pune",
            state="Maharashtra",
            tier="Tertiary Multi-Specialty",
            latitude=18.5250,
            longitude=73.8710,
            contact_number="+91 20 2612 8000",
            is_active=True,
            is_demo=False,
        )
        hosp2 = Hospital(
            id="hosp-2",
            hospital_code="HOSP-PUNE-02",
            name="Sahyadri Backup Hospital",
            district="Pune",
            state="Maharashtra",
            tier="Tertiary Specialty",
            latitude=18.5150,
            longitude=73.8400,
            contact_number="+91 20 2612 9000",
            is_active=True,
            is_demo=False,
        )
        hosp3 = Hospital(
            id="hosp-3",
            hospital_code="HOSP-PUNE-03",
            name="Ruby Hall Care Hub",
            district="Pune",
            state="Maharashtra",
            tier="Tertiary Specialty",
            latitude=18.5330,
            longitude=73.8770,
            contact_number="+91 20 2612 9500",
            is_active=True,
            is_demo=False,
        )
        db.add_all([phc1, hosp1, hosp2, hosp3])
        db.flush()

        # hosp1 has 1 ICU bed available (capacity 10, occupied 9)
        res1 = HospitalResource(
            hospital_id="hosp-1",
            icu_total=10,
            icu_occupied=9,
            icu_reserved=0,
            general_beds_total=50,
            general_beds_occupied=30,
            ventilators_total=5,
            ventilators_occupied=3,
            ventilators_reserved=0,
            oxygen_available=True,
            emergency_doctors_available=3,
            specialists_available=4,
        )
        res2 = HospitalResource(
            hospital_id="hosp-2",
            icu_total=12,
            icu_occupied=7,
            icu_reserved=0,
            general_beds_total=60,
            general_beds_occupied=35,
            ventilators_total=8,
            ventilators_occupied=3,
            ventilators_reserved=0,
            oxygen_available=True,
            emergency_doctors_available=4,
            specialists_available=5,
        )
        res3 = HospitalResource(
            hospital_id="hosp-3",
            icu_total=15,
            icu_occupied=10,
            icu_reserved=0,
            general_beds_total=80,
            general_beds_occupied=45,
            ventilators_total=10,
            ventilators_occupied=4,
            ventilators_reserved=0,
            oxygen_available=True,
            emergency_doctors_available=5,
            specialists_available=6,
        )
        db.add_all([res1, res2, res3])

        amb1 = Ambulance(
            id="amb-1",
            vehicle_number="MH-12-AM-1001",
            driver_name="Ramesh Pawar",
            driver_phone="+91 98220 11223",
            ambulance_type="ALS",
            has_ventilator=True,
            has_oxygen_cylinder=True,
            has_cardiac_monitor=True,
            has_defibrillator=True,
            home_hospital_id="hosp-1",
            current_latitude=18.8286,
            current_longitude=74.3789,
            is_available=True,
        )
        db.add(amb1)

        users = [
            User(
                username="phc_doc",
                email="phc@ruralcare.test",
                hashed_password=get_password_hash("pass123"),
                full_name="Dr. Shirur MO",
                role=UserRole.PHC_DOCTOR,
                associated_entity_id="phc-1",
            ),
            User(
                username="hosp1_staff",
                email="h1@ruralcare.test",
                hashed_password=get_password_hash("pass123"),
                full_name="Hosp 1 Staff",
                role=UserRole.HOSPITAL_STAFF,
                associated_entity_id="hosp-1",
            ),
            User(
                username="hosp2_staff",
                email="h2@ruralcare.test",
                hashed_password=get_password_hash("pass123"),
                full_name="Hosp 2 Staff",
                role=UserRole.HOSPITAL_STAFF,
                associated_entity_id="hosp-2",
            ),
            User(
                username="driver_1",
                email="d1@ruralcare.test",
                hashed_password=get_password_hash("pass123"),
                full_name="Driver Ramesh",
                role=UserRole.AMBULANCE_OPERATOR,
                associated_entity_id="amb-1",
            ),
            User(
                username="cmd_ops",
                email="cmd@ruralcare.test",
                hashed_password=get_password_hash("pass123"),
                full_name="Command Dispatcher",
                role=UserRole.COMMAND_CENTER,
                associated_entity_id=None,
            ),
            User(
                username="super_admin",
                email="admin@ruralcare.test",
                hashed_password=get_password_hash("pass123"),
                full_name="System Admin",
                role=UserRole.ADMIN,
                associated_entity_id=None,
            ),
        ]
        db.add_all(users)
        db.commit()
    finally:
        db.close()


@pytest.fixture(scope="module")
def client():
    seed_test_world()
    with TestClient(app) as c:
        yield c
    if os.path.exists(TEST_DB_PATH):
        try:
            os.remove(TEST_DB_PATH)
        except OSError:
            pass


def login_token(client: TestClient, username: str) -> str:
    res = client.post("/api/v1/auth/login", json={"username": username, "password": "pass123"})
    assert res.status_code == 200, res.text
    return res.json()["access_token"]


def auth_headers(token: str) -> dict:
    return {"Authorization": f"Bearer {token}"}


def test_rbac_and_websocket_security(client: TestClient):
    phc_tok = login_token(client, "phc_doc")
    hosp1_tok = login_token(client, "hosp1_staff")
    driver_tok = login_token(client, "driver_1")

    # 1. Unauthenticated REST rejection
    res = client.post("/api/v1/ambulances/amb-1/location", json={"latitude": 18.8, "longitude": 74.3})
    assert res.status_code == 401

    # 2. Cross-role REST rejection: PHC doctor cannot modify hospital resources
    res = client.put(
        "/api/v1/hospitals/hosp-1/resources",
        json={"icu_occupied": 5},
        headers=auth_headers(phc_tok),
    )
    assert res.status_code == 403

    # 3. Cross-entity rejection: hosp1 staff cannot modify hosp2 resources
    res = client.put(
        "/api/v1/hospitals/hosp-2/resources",
        json={"icu_occupied": 5},
        headers=auth_headers(hosp1_tok),
    )
    assert res.status_code == 403

    # 4. Unauthenticated & cross-entity WebSocket rejection
    with pytest.raises(Exception):
        with client.websocket_connect("/ws/command-center"):
            pass

    with pytest.raises(Exception):
        with client.websocket_connect(f"/ws/command-center?token={driver_tok}"):
            pass

    with pytest.raises(Exception):
        with client.websocket_connect(f"/ws/hospital/hosp-2?token={hosp1_tok}"):
            pass


def test_full_realtime_emergency_lifecycle_and_latencies(client: TestClient):
    phc_tok = login_token(client, "phc_doc")
    hosp1_tok = login_token(client, "hosp1_staff")
    hosp2_tok = login_token(client, "hosp2_staff")
    driver_tok = login_token(client, "driver_1")
    cmd_tok = login_token(client, "cmd_ops")
    admin_tok = login_token(client, "super_admin")

    # Open concurrent WebSockets for Command Center, PHC, Hospital 1, and Ambulance
    with client.websocket_connect(f"/ws/command-center?token={cmd_tok}") as ws_cmd, \
         client.websocket_connect(f"/ws/phc/phc-1?token={phc_tok}") as ws_phc, \
         client.websocket_connect(f"/ws/hospital/hosp-1?token={hosp1_tok}") as ws_h1, \
         client.websocket_connect(f"/ws/ambulance/amb-1?token={driver_tok}") as ws_amb:

        # Consume initial CONNECTED envelopes
        for ws in (ws_cmd, ws_phc, ws_h1, ws_amb):
            hello = ws.receive_json()
            assert hello["event_type"] == "CONNECTED"
            assert "seq" in hello

        # Verify WebSocket Heartbeat PING -> PONG
        ws_amb.send_text(json.dumps({"type": "PING", "client_ts": int(time.time() * 1000)}))
        pong = ws_amb.receive_json()
        assert pong["event_type"] == "PONG"

        # 1. PHC creates emergency referral needing ICU & Oxygen
        t0 = time.perf_counter()
        create_res = client.post(
            "/api/v1/referrals",
            json={
                "patient_name": "Asha Patil",
                "age": 61,
                "gender": "Female",
                "phc_id": "phc-1",
                "emergency_type": "Respiratory Failure",
                "symptoms": "Severe shortness of breath, hypoxia, needs ICU bed and ventilator.",
                "spo2": 79,
                "heart_rate": 124,
                "blood_pressure": "88/58",
            },
            headers=auth_headers(phc_tok),
        )
        create_ms = (time.perf_counter() - t0) * 1000
        assert create_res.status_code == 200, create_res.text
        referral = create_res.json()
        ref_id = referral["id"]
        assert referral["requirements"]["requires_icu"] is True

        # Verify PHC & Command Center receive REFERRAL_CREATED over WS
        phc_ev = ws_phc.receive_json()
        cmd_ev = ws_cmd.receive_json()
        assert phc_ev["event_type"] == "REFERRAL_CREATED"
        assert cmd_ev["event_type"] == "REFERRAL_CREATED"
        assert phc_ev["data"]["referral_id"] == ref_id

        # 2. Create a second referral to verify atomic ICU bed reservation conflict (1 bed total free at hosp-1)
        ref2_res = client.post(
            "/api/v1/referrals",
            json={
                "patient_name": "Concurrent Case",
                "age": 48,
                "gender": "Male",
                "phc_id": "phc-1",
                "emergency_type": "Cardiac Emergency",
                "symptoms": "Chest pain needs ICU bed.",
                "spo2": 85,
                "heart_rate": 115,
            },
            headers=auth_headers(phc_tok),
        )
        assert ref2_res.status_code == 200
        ref2_id = ref2_res.json()["id"]
        # Drain WS events from ref2 creation
        ws_phc.receive_json()
        ws_cmd.receive_json()

        # Accept ref1 at hosp-1 -> atomically reserves the 1 available ICU bed & assigns amb-1
        accept_res = client.post(
            f"/api/v1/referrals/{ref_id}/accept?hospital_id=hosp-1",
            headers=auth_headers(phc_tok),
        )
        assert accept_res.status_code == 200, accept_res.text
        assert accept_res.json()["ambulance_id"] == "amb-1"
        assert accept_res.json()["referral_status"] == "AMBULANCE_ASSIGNED"

        # Attempting to book the same last ICU bed at hosp-1 for ref2 MUST fail with 409 Conflict!
        conflict_res = client.post(
            f"/api/v1/referrals/{ref2_id}/accept?hospital_id=hosp-1",
            headers=auth_headers(phc_tok),
        )
        assert conflict_res.status_code == 409

        # Cancel ref2 cleanly
        client.post(f"/api/v1/referrals/{ref2_id}/cancel", headers=auth_headers(phc_tok))

        # Drain WS events until queue clean on cmd/phc/h1/amb by checking we got REFERRAL_ACCEPTED & AMBULANCE_ASSIGNED
        amb_events = [ws_amb.receive_json() for _ in range(2)]
        amb_event_types = {e["event_type"] for e in amb_events}
        assert "REFERRAL_ACCEPTED" in amb_event_types
        assert "AMBULANCE_ASSIGNED" in amb_event_types

        # Drain cmd/phc/h1 pending messages from accept + cancel
        for _ in range(5):
            try:
                pass
            except Exception:
                break

        # 3. Start Journey & Send Real GPS Update -> measure GPS ingestion + WS propagation latency
        start_res = client.post("/api/v1/ambulances/amb-1/journey/start", headers=auth_headers(driver_tok))
        assert start_res.status_code == 200
        assert start_res.json()["referral_status"] == "IN_TRANSIT"

        t_gps_start = time.perf_counter()
        gps_res = client.post(
            "/api/v1/ambulances/amb-1/location",
            json={
                "latitude": 18.7512,
                "longitude": 74.2104,
                "speed": 62.5,
                "heading": 225.0,
                "accuracy": 8.4,
                "is_simulated": False,
            },
            headers=auth_headers(driver_tok),
        )
        gps_api_ms = (time.perf_counter() - t_gps_start) * 1000
        assert gps_res.status_code == 200
        assert gps_res.json()["accuracy"] == 8.4

        # Receive until AMBULANCE_LOCATION_UPDATED arrives at Command Center
        ws_prop_ms = None
        for _ in range(10):
            msg = ws_cmd.receive_json()
            if msg["event_type"] == "AMBULANCE_LOCATION_UPDATED" and msg["data"].get("latitude") == 18.7512:
                ws_prop_ms = (time.perf_counter() - t_gps_start) * 1000
                break
        assert ws_prop_ms is not None

        # Verify location persisted in ambulance_locations
        hist_res = client.get("/api/v1/ambulances/amb-1/locations", headers=auth_headers(driver_tok))
        assert hist_res.status_code == 200
        assert any(p["latitude"] == 18.7512 and p["accuracy"] == 8.4 for p in hist_res.json())

        # 4. Offline GPS Batch Sync test
        batch_res = client.post(
            "/api/v1/ambulances/amb-1/locations/batch",
            json={
                "locations": [
                    {
                        "latitude": 18.7400,
                        "longitude": 74.1900,
                        "speed": 58.0,
                        "heading": 220.0,
                        "accuracy": 11.0,
                        "timestamp": (datetime.utcnow() - timedelta(seconds=10)).isoformat(),
                    },
                    {
                        "latitude": 18.7310,
                        "longitude": 74.1750,
                        "speed": 60.0,
                        "heading": 222.0,
                        "accuracy": 7.5,
                        "timestamp": datetime.utcnow().isoformat(),
                    },
                ]
            },
            headers=auth_headers(driver_tok),
        )
        assert batch_res.status_code == 200
        assert batch_res.json()["synced_count"] == 2
        assert batch_res.json()["latest_latitude"] == 18.7310

        # 5. Hospital Resource Depletion Bounds & Dynamic Rerouting Trigger
        bad_res = client.put(
            "/api/v1/hospitals/hosp-1/resources",
            json={"icu_occupied": 99},
            headers=auth_headers(hosp1_tok),
        )
        assert bad_res.status_code == 422

        t_reroute = time.perf_counter()
        deplete_res = client.put(
            "/api/v1/hospitals/hosp-1/resources",
            json={"icu_occupied": 10},
            headers=auth_headers(hosp1_tok),
        )
        reroute_ms = (time.perf_counter() - t_reroute) * 1000
        assert deplete_res.status_code == 200

        # Referral must now be AT_RISK with an open PENDING_APPROVAL ReroutingDecision
        ref_state = client.get(f"/api/v1/referrals/{ref_id}", headers=auth_headers(phc_tok)).json()
        assert ref_state["status"] == "AT_RISK"

        decs = client.get(f"/api/v1/rerouting/referral/{ref_id}", headers=auth_headers(cmd_tok)).json()
        assert len(decs) == 1
        assert decs[0]["approval_status"] == "PENDING_APPROVAL"
        first_rec_hosp_id = decs[0]["recommended_hospital_id"]
        assert first_rec_hosp_id in ("hosp-2", "hosp-3")

        # 6. Deduplication check: another GPS update while AT_RISK must NOT create duplicate pending alerts!
        client.post(
            "/api/v1/ambulances/amb-1/location",
            json={"latitude": 18.7250, "longitude": 74.1600, "speed": 55.0, "heading": 220.0},
            headers=auth_headers(driver_tok),
        )
        decs_after_gps = client.get(f"/api/v1/rerouting/referral/{ref_id}", headers=auth_headers(cmd_tok)).json()
        assert len(decs_after_gps) == 1  # No duplicate DB decision!

        # 7. Reject first candidate -> evaluates next best alternative
        rej_res = client.post(
            f"/api/v1/rerouting/{ref_id}/reject",
            json={"reason": "ED diversion requested"},
            headers=auth_headers(driver_tok),
        )
        assert rej_res.status_code == 200
        next_eval = rej_res.json()["next_evaluation"]
        assert next_eval["recommended_hospital_id"] in ("hosp-2", "hosp-3")
        assert next_eval["recommended_hospital_id"] != first_rec_hosp_id
        second_rec_hosp_id = next_eval["recommended_hospital_id"]

        # 8. Approve reroute to hosp-2 explicitly -> atomic reservation transfer + REROUTING
        approve_res = client.post(
            f"/api/v1/rerouting/{ref_id}/approve?target_hospital_id=hosp-2",
            headers=auth_headers(driver_tok),
        )
        assert approve_res.status_code == 200
        assert approve_res.json()["new_hospital_id"] == "hosp-2"
        assert approve_res.json()["referral_status"] == "REROUTING"

        # Receiving hospital confirms readiness -> IN_TRANSIT
        confirm_res = client.post(
            f"/api/v1/rerouting/{ref_id}/hospital-confirm",
            headers=auth_headers(hosp2_tok),
        )
        assert confirm_res.status_code == 200
        assert confirm_res.json()["hospital_confirmed"] is True
        assert confirm_res.json()["referral_status"] == "IN_TRANSIT"

        # 9. Arrive & Complete Referral -> frees ambulance & releases reservation
        arrive_res = client.post("/api/v1/ambulances/amb-1/journey/arrive", headers=auth_headers(driver_tok))
        assert arrive_res.status_code == 200
        assert arrive_res.json()["referral_status"] == "ARRIVED"

        comp_res = client.post(f"/api/v1/referrals/{ref_id}/complete", headers=auth_headers(hosp2_tok))
        assert comp_res.status_code == 200
        assert comp_res.json()["referral_status"] == "COMPLETED"

        amb_after = client.get("/api/v1/ambulances/amb-1", headers=auth_headers(admin_tok)).json()
        assert amb_after["is_available"] is True

        # 10. Check route & admin endpoints + WS SYNC catchup
        route_res = client.get("/api/v1/ambulances/amb-1/route", headers=auth_headers(cmd_tok))
        assert route_res.status_code == 200
        assert "distance_km" in route_res.json()
        assert "traffic_eta_minutes" in route_res.json()

        admin_stats = client.get("/api/v1/admin/stats", headers=auth_headers(admin_tok))
        assert admin_stats.status_code == 200
        assert admin_stats.json()["total_hospitals"] == 3

        # Reconnect WS and request missed events via SYNC
        with client.websocket_connect(f"/ws/command-center?token={cmd_tok}") as ws_reconn:
            hello2 = ws_reconn.receive_json()
            assert hello2["event_type"] == "CONNECTED"
            ws_reconn.send_text(json.dumps({"type": "SYNC", "last_seq": 1}))
            sync_resp = ws_reconn.receive_json()
            assert sync_resp["event_type"] == "SYNC_RESPONSE"
            assert len(sync_resp["data"]["missed_events"]) > 0

        print(
            f"\n[BENCHMARK] referral_create_ms={create_ms:.1f} | "
            f"gps_ingest_ms={gps_api_ms:.1f} | ws_prop_ms={ws_prop_ms:.1f} | "
            f"reroute_eval_ms={reroute_ms:.1f} | alt_after_reject={second_rec_hosp_id}"
        )


def test_security_hardening(client: TestClient):
    from app.core.security import verify_password
    from app.core.config import Settings

    # 1. Per-user salted bcrypt produces distinct hashes for identical passwords
    h1 = get_password_hash("SamePass!23")
    h2 = get_password_hash("SamePass!23")
    assert h1.startswith("$2")
    assert h1 != h2
    assert verify_password("SamePass!23", h1) is True

    # 2. Deep health endpoint verifies database connectivity + WS metrics
    health = client.get("/health")
    assert health.status_code == 200
    assert health.json()["database_connected"] is True
    assert "active_ws_channels" in health.json()
    assert health.headers.get("x-content-type-options") == "nosniff"
    assert health.headers.get("x-frame-options") == "DENY"

    # 2b. Super Admin hospital edit, ambulance registration, and password reset
    admin_tok = login_token(client, "super_admin")
    edit_hosp = client.put(
        "/api/v1/admin/hospitals/hosp-1",
        json={"contact_number": "+91 20 2612 8888", "icu_total": 14, "is_demo": False},
        headers=auth_headers(admin_tok),
    )
    assert edit_hosp.status_code == 200
    assert edit_hosp.json()["contact_number"] == "+91 20 2612 8888"
    assert edit_hosp.json()["icu_total"] == 14

    new_amb = client.post(
        "/api/v1/admin/ambulances",
        json={
            "vehicle_number": "MH-12-EM-9999",
            "driver_name": "Kiran More",
            "driver_phone": "+91 98220 99999",
            "home_hospital_id": "hosp-1",
        },
        headers=auth_headers(admin_tok),
    )
    assert new_amb.status_code == 200
    driver_pw = new_amb.json()["provisioned_credentials"]["temporary_password"]
    driver_user = new_amb.json()["provisioned_credentials"]["username"]
    assert client.post("/api/v1/auth/login", json={"username": driver_user, "password": driver_pw}).status_code == 200

    rst = client.post(
        f"/api/v1/admin/users/{driver_user}/reset-password",
        headers=auth_headers(admin_tok),
    )
    assert rst.status_code == 200
    assert client.post(
        "/api/v1/auth/login",
        json={"username": driver_user, "password": rst.json()["temporary_password"]},
    ).status_code == 200

    # 3. Password change rotation flow
    tok = login_token(client, "hosp2_staff")
    chg = client.post(
        "/api/v1/auth/change-password",
        json={"current_password": "pass123", "new_password": "NewSecurePassword@2026"},
        headers=auth_headers(tok),
    )
    assert chg.status_code == 200

    old_try = client.post("/api/v1/auth/login", json={"username": "hosp2_staff", "password": "pass123"})
    assert old_try.status_code == 401
    new_try = client.post(
        "/api/v1/auth/login",
        json={"username": "hosp2_staff", "password": "NewSecurePassword@2026"},
    )
    assert new_try.status_code == 200

    # 4. Production startup safety checks reject dev JWT secret / SQLite
    bad_prod = Settings(ENVIRONMENT="production", DATABASE_URL="postgresql://x", JWT_SECRET="short")
    with pytest.raises(RuntimeError):
        bad_prod.validate_production_safety()

    bad_sqlite = Settings(
        ENVIRONMENT="production",
        DATABASE_URL="sqlite:///./ruralcare.db",
        JWT_SECRET="a" * 40,
    )
    with pytest.raises(RuntimeError):
        bad_sqlite.validate_production_safety()

    # 5. Brute-force rate limiter returns HTTP 429 after repeated failed attempts
    statuses = []
    for _ in range(16):
        r = client.post("/api/v1/auth/login", json={"username": "brute_target", "password": "wrong"})
        statuses.append(r.status_code)
    assert 429 in statuses

    # 6. Bulk CSV Hospital Import across India + DPDP archived PII anonymization
    csv_payload = (
        "name,state,district,city,latitude,longitude,contact_number,icu_total\n"
        "Sahyadri Satara Unit,Maharashtra,Satara,Satara,17.6805,74.0183,+91 2162 222111,12\n"
    )
    imp = client.post(
        "/api/v1/admin/hospitals/import-csv",
        files={"file": ("satara.csv", csv_payload.encode("utf-8"), "text/csv")},
        headers=auth_headers(admin_tok),
    )
    assert imp.status_code == 200
    assert imp.json()["imported_count"] == 1

    hier = client.get("/api/v1/hospitals/locations/hierarchy").json()["hierarchy"]
    assert "Satara" in hier["Maharashtra"]

    dpdp = client.post(
        "/api/v1/admin/privacy/anonymize-archived?older_than_days=0",
        headers=auth_headers(admin_tok),
    )
    assert dpdp.status_code == 200
    assert dpdp.json()["anonymized_patients"] >= 1
