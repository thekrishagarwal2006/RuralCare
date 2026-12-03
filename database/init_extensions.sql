-- RuralCare PostgreSQL Extension Initialization
-- Schema tables and idempotent column updates are managed at API startup by
-- SQLAlchemy (Base.metadata.create_all + ensure_schema_updates).
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS "postgis";
