from sqlalchemy import create_engine, inspect, text
from sqlalchemy.orm import sessionmaker, declarative_base
from app.core.config import settings

db_url = settings.DATABASE_URL
if db_url.startswith("postgres://"):
    db_url = db_url.replace("postgres://", "postgresql://", 1)
elif db_url.startswith("postgres+psycopg://"):
    db_url = db_url.replace("postgres+psycopg://", "postgresql+psycopg://", 1)
if db_url.startswith("postgresql+psycopg://"):
    try:
        import psycopg  # noqa: F401
    except ImportError:
        db_url = db_url.replace("postgresql+psycopg://", "postgresql://", 1)

connect_args = {}

if db_url.startswith("sqlite"):
    connect_args = {"check_same_thread": False, "timeout": 30}
else:
    connect_args = {"connect_timeout": 10}

engine = create_engine(db_url, connect_args=connect_args)
SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)

Base = declarative_base()

def ensure_schema_updates():
    """Idempotently add any new columns to existing SQLite/PostgreSQL tables."""
    inspector = inspect(engine)
    table_names = set(inspector.get_table_names())

    alter_statements = {
        "hospitals": [
            ("hospital_code", "VARCHAR(50)"),
            ("osm_id", "VARCHAR(64)"),
            ("city", "VARCHAR(100) DEFAULT 'Pune'"),
            ("address", "TEXT"),
            ("pincode", "VARCHAR(20)"),
            ("is_demo", "BOOLEAN DEFAULT 0"),
        ],
        "phc_centers": [
            ("city", "VARCHAR(100) DEFAULT 'Pune'"),
        ],
        "hospital_resources": [
            ("icu_reserved", "INTEGER DEFAULT 0"),
            ("ventilators_reserved", "INTEGER DEFAULT 0"),
        ],
        "ambulances": [
            ("ambulance_type", "VARCHAR(20) DEFAULT 'ALS'"),
            ("has_ventilator", "BOOLEAN DEFAULT 1"),
            ("has_oxygen_cylinder", "BOOLEAN DEFAULT 1"),
            ("has_cardiac_monitor", "BOOLEAN DEFAULT 1"),
            ("has_defibrillator", "BOOLEAN DEFAULT 1"),
            ("home_hospital_id", "VARCHAR(36)"),
            ("last_speed", "FLOAT DEFAULT 0.0"),
            ("last_heading", "FLOAT DEFAULT 0.0"),
            ("last_accuracy", "FLOAT"),
            ("last_location_at", "DATETIME"),
            ("connection_status", "VARCHAR(30) DEFAULT 'OFFLINE'"),
        ],
        "ambulance_locations": [
            ("accuracy", "FLOAT"),
            ("is_simulated", "BOOLEAN DEFAULT 0"),
        ],
        "rerouting_decisions": [
            ("approval_status", "VARCHAR(30) DEFAULT 'PENDING_APPROVAL'"),
            ("hospital_confirmed", "BOOLEAN DEFAULT 0"),
            ("approved_by_user_id", "VARCHAR(36)"),
            ("confirmed_by_hospital_user_id", "VARCHAR(36)"),
            ("rejection_reason", "TEXT"),
            ("resolved_at", "DATETIME"),
        ],
        "patients": [
            ("abha_id", "VARCHAR(30)"),
        ],
        "referrals": [
            ("outcome_status", "VARCHAR(40)"),
            ("outcome_notes", "TEXT"),
            ("feedback_rating", "INTEGER"),
            ("handover_pin", "VARCHAR(6)"),
            ("handover_verified_at", "DATETIME"),
            ("completed_at", "DATETIME"),
        ],
    }

    with engine.begin() as conn:
        for table, columns in alter_statements.items():
            if table not in table_names:
                continue
            existing = {col["name"] for col in inspector.get_columns(table)}
            for col_name, col_def in columns:
                if col_name not in existing:
                    # PostgreSQL uses FALSE/TRUE instead of 0/1 for BOOLEAN defaults
                    pg_def = col_def
                    if not db_url.startswith("sqlite"):
                        pg_def = col_def.replace("BOOLEAN DEFAULT 0", "BOOLEAN DEFAULT FALSE").replace("BOOLEAN DEFAULT 1", "BOOLEAN DEFAULT TRUE")
                        pg_def = pg_def.replace("DATETIME", "TIMESTAMP")
                    conn.execute(text(f"ALTER TABLE {table} ADD COLUMN {col_name} {pg_def}"))

def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
