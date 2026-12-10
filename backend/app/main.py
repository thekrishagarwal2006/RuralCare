import asyncio
import json
from datetime import datetime, timezone
from contextlib import asynccontextmanager
from typing import Optional
from fastapi import FastAPI, Request, Response, WebSocket, WebSocketDisconnect, Query, status
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import text
from app.core.config import settings
from app.core.database import engine, Base, SessionLocal, ensure_schema_updates
from app.core.security import get_user_from_token
from app.models.models import User, UserRole, Referral, PHCCenter, Hospital, Ambulance, ACTIVE_REFERRAL_STATUSES
from app.api import auth, phc, hospitals, referrals, ambulances, rerouting, command_center, demo, admin
from app.websocket.connection_manager import ws_manager


@asynccontextmanager
async def lifespan(app: FastAPI):
    # Enforce production secret & database checks
    settings.validate_production_safety()

    # Initialise Database Tables & idempotent column migrations, guarded against multi-instance startup races
    is_postgres = not settings.DATABASE_URL.startswith("sqlite")
    lock_conn = None
    try:
        if is_postgres:
            lock_conn = engine.connect()
            lock_conn.execute(text("SELECT pg_advisory_lock(8842101)"))

        Base.metadata.create_all(bind=engine)
        ensure_schema_updates()

        # Auto-seed database if empty, otherwise non-destructively sync any newly added verified CSV entries
        try:
            db = SessionLocal()
            user_count = db.query(User).count()
            is_pune_dataset = db.query(PHCCenter).filter(PHCCenter.id == "phc-shirur-01").first() is not None
            needs_sync = False
            if is_pune_dataset:
                needs_sync = (
                    db.query(Hospital).count() < 150
                    or db.query(PHCCenter).count() < 51
                    or db.query(Ambulance).count() < 50
                    or db.query(PHCCenter)
                    .filter(PHCCenter.id == "phc-mh-27", PHCCenter.name.like("%Urban PHC%"))
                    .first()
                    is not None
                )
            db.close()
            if user_count == 0:
                print("Scheduling background seed of verified Pune OSM dataset...")
                from ingest_pune_verified import ingest_verified_pune_data
                asyncio.create_task(asyncio.to_thread(ingest_verified_pune_data))
            elif is_pune_dataset and needs_sync:
                print("Scheduling background sync of verified Pune OSM dataset...")
                from ingest_pune_verified import sync_verified_pune_dataset_to_db
                asyncio.create_task(asyncio.to_thread(sync_verified_pune_dataset_to_db))
        except Exception as e:
            print(f"Auto-seed check skipped/failed: {e}")
    finally:
        if lock_conn is not None:
            try:
                lock_conn.execute(text("SELECT pg_advisory_unlock(8842101)"))
            except Exception:
                pass
            lock_conn.close()

    await ws_manager.init_redis()
    try:
        yield
    finally:
        await ws_manager.close_redis()


app = FastAPI(
    title=settings.APP_NAME,
    description="RuralCare AI-Powered Emergency Hospital Referral & Rerouting API",
    version="2.0.0",
    lifespan=lifespan,
)

# CORS Configuration (strict allowlist in production; dev allows localhost/LAN testing)
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins_list if settings.is_production else ["*"],
    allow_credentials=settings.is_production,
    allow_methods=["GET", "POST", "PUT", "DELETE", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type"],
)


@app.middleware("http")
async def add_security_headers(request: Request, call_next):
    response = await call_next(request)
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["X-Frame-Options"] = "DENY"
    response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
    return response

# Register REST Routers
app.include_router(auth.router, prefix="/api/v1")
app.include_router(phc.router, prefix="/api/v1")
app.include_router(hospitals.router, prefix="/api/v1")
app.include_router(referrals.router, prefix="/api/v1")
app.include_router(ambulances.router, prefix="/api/v1")
app.include_router(rerouting.router, prefix="/api/v1")
app.include_router(command_center.router, prefix="/api/v1")
app.include_router(demo.router, prefix="/api/v1")
app.include_router(admin.router, prefix="/api/v1")


@app.get("/")
def root():
    return {
        "name": settings.APP_NAME,
        "status": "online",
        "version": "2.0.0",
        "docs_url": "/docs",
    }


@app.get("/health")
def health_check(response: Response):
    db_ok = False
    try:
        db = SessionLocal()
        db.execute(text("SELECT 1"))
        db.close()
        db_ok = True
    except Exception:
        db_ok = False

    if not db_ok:
        response.status_code = status.HTTP_503_SERVICE_UNAVAILABLE

    ws_conns = sum(len(v) for v in ws_manager.active_connections.values())
    return {
        "status": "healthy" if db_ok else "degraded",
        "environment": settings.ENVIRONMENT,
        "database_connected": db_ok,
        "redis_connected": ws_manager.redis is not None,
        "active_ws_channels": len(ws_manager.active_connections),
        "active_ws_connections": ws_conns,
        "timestamp": datetime.now(timezone.utc).isoformat(),
    }


def _authenticate_ws(websocket: WebSocket, token: Optional[str]) -> Optional[User]:
    """Extract JWT from query param or header and resolve the User."""
    raw_token = token
    if not raw_token:
        auth_header = websocket.headers.get("authorization")
        if auth_header and auth_header.lower().startswith("bearer "):
            raw_token = auth_header.split(" ", 1)[1].strip()
    if not raw_token:
        return None
    db = SessionLocal()
    try:
        return get_user_from_token(raw_token, db)
    finally:
        db.close()


async def _handle_ws_loop(websocket: WebSocket, channel: str, user_role: str):
    await ws_manager.connect(websocket, channel, user_role=user_role)
    try:
        while True:
            raw_text = await websocket.receive_text()
            try:
                msg = json.loads(raw_text)
            except Exception:
                msg = {"type": raw_text.strip().upper()}

            msg_type = (msg.get("type") or "").upper()
            if msg_type == "PING":
                await websocket.send_text(
                    json.dumps(
                        {
                            "event_type": "PONG",
                            "timestamp": datetime.now(timezone.utc).isoformat(),
                            "seq": ws_manager._seq,
                            "data": {"client_ts": msg.get("client_ts")},
                        }
                    )
                )
            elif msg_type == "SYNC":
                last_seq = int(msg.get("last_seq") or 0)
                missed = ws_manager.get_events_since(channel, last_seq)
                await websocket.send_text(
                    json.dumps(
                        {
                            "event_type": "SYNC_RESPONSE",
                            "timestamp": datetime.now(timezone.utc).isoformat(),
                            "seq": ws_manager._seq,
                            "data": {
                                "missed_events": missed,
                                "current_seq": ws_manager._seq,
                            },
                        }
                    )
                )
    except WebSocketDisconnect:
        ws_manager.disconnect(websocket, channel)


@app.websocket("/ws/hospital/{hospital_id}")
async def websocket_hospital(
    websocket: WebSocket,
    hospital_id: str,
    token: Optional[str] = Query(default=None),
):
    user = _authenticate_ws(websocket, token)
    if not user:
        await websocket.close(code=4401, reason="Authentication required")
        return
    if user.role not in (UserRole.COMMAND_CENTER, UserRole.ADMIN, UserRole.HOSPITAL_STAFF):
        await websocket.close(code=4403, reason="Forbidden for role")
        return
    if user.role == UserRole.HOSPITAL_STAFF and user.associated_entity_id and user.associated_entity_id != hospital_id:
        await websocket.close(code=4403, reason="Cannot subscribe to another hospital's private channel")
        return
    await _handle_ws_loop(websocket, f"hospital/{hospital_id}", user.role.value)


@app.websocket("/ws/phc/{phc_id}")
async def websocket_phc(
    websocket: WebSocket,
    phc_id: str,
    token: Optional[str] = Query(default=None),
):
    user = _authenticate_ws(websocket, token)
    if not user:
        await websocket.close(code=4401, reason="Authentication required")
        return
    if user.role not in (UserRole.COMMAND_CENTER, UserRole.ADMIN, UserRole.PHC_DOCTOR):
        await websocket.close(code=4403, reason="Forbidden for role")
        return
    if user.role == UserRole.PHC_DOCTOR and user.associated_entity_id and user.associated_entity_id != phc_id:
        await websocket.close(code=4403, reason="Cannot subscribe to another PHC channel")
        return
    await _handle_ws_loop(websocket, f"phc/{phc_id}", user.role.value)


@app.websocket("/ws/ambulance/{ambulance_id}")
async def websocket_ambulance(
    websocket: WebSocket,
    ambulance_id: str,
    token: Optional[str] = Query(default=None),
):
    user = _authenticate_ws(websocket, token)
    if not user:
        await websocket.close(code=4401, reason="Authentication required")
        return

    allowed = user.role in (UserRole.COMMAND_CENTER, UserRole.ADMIN)
    if user.role == UserRole.AMBULANCE_OPERATOR:
        allowed = (not user.associated_entity_id) or (user.associated_entity_id == ambulance_id)
    elif user.role == UserRole.PHC_DOCTOR and user.associated_entity_id:
        # Allow PHC doctor tracking an active referral assigned to this ambulance
        db = SessionLocal()
        try:
            has_ref = (
                db.query(Referral)
                .filter(
                    Referral.phc_id == user.associated_entity_id,
                    Referral.assigned_ambulance_id == ambulance_id,
                    Referral.status.in_(ACTIVE_REFERRAL_STATUSES),
                )
                .first()
            )
            allowed = has_ref is not None
        finally:
            db.close()
    elif user.role == UserRole.HOSPITAL_STAFF and user.associated_entity_id:
        db = SessionLocal()
        try:
            has_ref = (
                db.query(Referral)
                .filter(
                    Referral.assigned_hospital_id == user.associated_entity_id,
                    Referral.assigned_ambulance_id == ambulance_id,
                    Referral.status.in_(ACTIVE_REFERRAL_STATUSES),
                )
                .first()
            )
            allowed = has_ref is not None
        finally:
            db.close()

    if not allowed:
        await websocket.close(code=4403, reason="Not authorized for this ambulance channel")
        return
    await _handle_ws_loop(websocket, f"ambulance/{ambulance_id}", user.role.value)


@app.websocket("/ws/command-center")
async def websocket_command_center(
    websocket: WebSocket,
    token: Optional[str] = Query(default=None),
):
    user = _authenticate_ws(websocket, token)
    if not user:
        await websocket.close(code=4401, reason="Authentication required")
        return
    if user.role not in (UserRole.COMMAND_CENTER, UserRole.ADMIN):
        await websocket.close(code=4403, reason="Command center authorization required")
        return
    await _handle_ws_loop(websocket, "command-center", user.role.value)


@app.websocket("/ws/admin")
async def websocket_admin(
    websocket: WebSocket,
    token: Optional[str] = Query(default=None),
):
    user = _authenticate_ws(websocket, token)
    if not user:
        await websocket.close(code=4401, reason="Authentication required")
        return
    if user.role not in (UserRole.ADMIN, UserRole.COMMAND_CENTER):
        await websocket.close(code=4403, reason="Admin authorization required")
        return
    await _handle_ws_loop(websocket, "admin", user.role.value)


@app.websocket("/ws/network")
async def websocket_network(
    websocket: WebSocket,
    token: Optional[str] = Query(default=None),
):
    """Authenticated shared channel for non-PII hospital capacity and operational network updates."""
    user = _authenticate_ws(websocket, token)
    if not user:
        await websocket.close(code=4401, reason="Authentication required")
        return
    await _handle_ws_loop(websocket, "network", user.role.value)
