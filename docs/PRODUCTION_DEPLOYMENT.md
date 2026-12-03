# RuralCare Production Deployment Guide (Step 1 & Step 2)

## 1. Security Hardening Implemented
- **Per-user Salted `bcrypt` Password Hashing** ([security.py](file:///c:/Users/yogit/OneDrive/Desktop/EDI%20Project/backend/app/core/security.py)): All new/seeded/updated passwords use `bcrypt` (`rounds=12`). Legacy dev hashes are transparently upgraded upon login.
- **Brute-Force Rate Limiting & Password Rotation** ([auth.py](file:///c:/Users/yogit/OneDrive/Desktop/EDI%20Project/backend/app/api/auth.py)): Sliding-window rate limit (`HTTP 429`) on `/api/v1/auth/login` plus authenticated `POST /api/v1/auth/change-password`.
- **Production Startup Guardrails** ([config.py](file:///c:/Users/yogit/OneDrive/Desktop/EDI%20Project/backend/app/core/config.py), [main.py](file:///c:/Users/yogit/OneDrive/Desktop/EDI%20Project/backend/app/main.py)): When `ENVIRONMENT=production`, FastAPI rejects startup if `JWT_SECRET` is the dev default (< 32 chars) or if `DATABASE_URL` points to SQLite.
- **Strict CORS & Security Headers** ([main.py](file:///c:/Users/yogit/OneDrive/Desktop/EDI%20Project/backend/app/main.py)): Restricts `CORSMiddleware` to configured `CORS_ORIGINS` in production and sets `X-Content-Type-Options`, `X-Frame-Options`, and `Referrer-Policy`.
- **Production Login Hygiene** ([Login.tsx](file:///c:/Users/yogit/OneDrive/Desktop/EDI%20Project/frontend/src/pages/auth/Login.tsx)): Quick demo credential buttons are hidden when `VITE_ENABLE_DEMO_PRESETS=false`.

---

## 2. Production Stack Deployment (PostgreSQL + PostGIS + Redis + Caddy HTTPS + Self-Hosted OSRM)

1. **Create `.env` from template**:
   ```bash
   cp .env.production.example .env
   openssl rand -hex 32   # paste into JWT_SECRET in .env
   ```
   Set `APP_DOMAIN`, `TLS_EMAIL`, `CORS_ORIGINS`, `POSTGRES_PASSWORD`, and `DATABASE_URL`.

2. **Prepare Maharashtra OSRM Road Graph (self-hosted sub-100ms routing)**:
   ```bash
   bash scripts/prepare_osrm_maharashtra.sh
   ```

3. **Launch Production Stack with Automatic HTTPS/WSS (Caddy)**:
   ```bash
   docker compose -f docker-compose.prod.yml up -d --build
   ```
   Caddy automatically provisions Let's Encrypt TLS certificates for `APP_DOMAIN`, enabling `https://` and `wss://` for smartphone GPS tracking (`navigator.geolocation.watchPosition()`).
