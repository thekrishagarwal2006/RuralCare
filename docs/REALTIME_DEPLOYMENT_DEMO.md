# RuralCare Real-Time System: Deployment, HTTPS Smartphone GPS & Multi-Device Demo Guide

## 1. Architecture Summary

RuralCare runs a real-time synchronized workflow across 5 portals over FastAPI, WebSockets, optional Redis Pub/Sub, SQLAlchemy (SQLite / PostgreSQL + PostGIS), Leaflet + OpenStreetMap, and OSRM routing:

1. **PHC Doctor Portal** (`/phc`, `/phc/create-referral`, `/phc/recommendations/:id`, `/phc/track/:id`)
2. **Hospital Staff Portal** (`/hospital`, `/hospital/incoming`, `/hospital/resources`)
3. **Ambulance Operator Mobile HUD** (`/ambulance`) — uses real device hardware GPS (`navigator.geolocation.watchPosition`)
4. **Command Center Portal** (`/command-center`, `/live-map`, `/audit-logs`)
5. **Super Admin Portal** (`/super-admin`)

---

## 2. Running Locally (HTTP — Desktop / Emulator)

### Backend (FastAPI on port `8001`)
```powershell
cd backend
python -m uvicorn app.main:app --host 0.0.0.0 --port 8001
```
Optional Redis Pub/Sub (recommended when running multiple backend workers):
```powershell
docker compose up -d redis
```

### Frontend (Vite on port `3000`)
```powershell
cd frontend
npm run dev
```
Note: `frontend/vite.config.ts` proxies `/api/*` to `http://127.0.0.1:8001` and `/ws/*` to `ws://127.0.0.1:8001` so mobile devices connected via Vite do not need separate CORS/port access.

---

## 3. Running Over HTTPS for Real Smartphone GPS Tracking

Mobile browsers (Android Chrome / iOS Safari) block `navigator.geolocation.watchPosition()` on non-HTTPS LAN IPs (`http://192.168.x.x:3000`). To test with a real moving smartphone over Wi-Fi/hotspot:

1. Generate a local TLS certificate (e.g. using `mkcert` or `openssl`) matching your laptop's LAN IP:
   ```powershell
   mkdir certs
   openssl req -x509 -newkey rsa:2048 -keyout certs/key.pem -out certs/cert.pem -days 365 -nodes -subj "/CN=ruralcare.local"
   ```
2. Start Vite with SSL paths:
   ```powershell
   cd frontend
   $env:VITE_SSL_KEY="../certs/key.pem"
   $env:VITE_SSL_CERT="../certs/cert.pem"
   npm run dev
   ```
3. On your smartphone connected to the same Wi-Fi/hotspot, open:
   `https://<YOUR-LAPTOP-LAN-IP>:3000/ambulance`
   Accept the development certificate warning, sign in with `driver1` / `driver123`, and tap **Start Journey (Live GPS)**.

Alternatively, expose localhost cleanly over HTTPS using a tunnel (`ngrok http 3000` or Cloudflare Tunnel) and navigate directly to the `https://` URL on the phone.

---

## 4. WebSocket Authentication & Synchronization Protocol

All WebSocket endpoints require a valid JWT token via `?token=<jwt>` (or `Authorization: Bearer <jwt>`):

- `/ws/phc/{phc_id}?token=...`
- `/ws/hospital/{hospital_id}?token=...`
- `/ws/ambulance/{ambulance_id}?token=...`
- `/ws/command-center?token=...`
- `/ws/admin?token=...`
- `/ws/network?token=...` (non-PII hospital capacity broadcasts)

Every server event includes:
- `event_id` (UUID) for client deduplication
- `seq` (monotonic sequence number) for out-of-order rejection
- `timestamp` (UTC ISO-8601)

Clients send `{ "type": "PING", "client_ts": <ms> }` every 15s (expecting `PONG`) and `{ "type": "SYNC", "last_seq": <seq> }` upon reconnect to receive missed events cleanly.

---

## 5. Multi-Device End-Semester Demonstration Script

Open 4 browser sessions (or 3 laptop windows + 1 smartphone):
1. **PHC Doctor (`phc_shirur` / `ShirurDoctor@2026`)**: Create critical emergency referral -> view ranked recommendations -> **Select & Dispatch** (atomically reserves ICU bed + assigns nearest equipped ambulance).
2. **Ambulance Operator on Smartphone (`driver1` / `driver123`)**: Tap **Start Journey (Live GPS)** and walk/drive -> coordinates stream every ~2.5s via `POST /ambulances/{id}/location`, updating markers smoothly across Command Center, PHC Tracker, and Hospital portals simultaneously (or buffers offline in `localStorage` if cellular connectivity drops and batch-syncs via `POST /ambulances/{id}/locations/batch`).
3. **Hospital ER Staff (`hosp_a_1` / `A@2026Secure` or assigned hospital user)**: Open **Resource Management**, reduce available ICU beds to `0`, and save -> affected in-transit referral transitions to `AT_RISK`, OSRM evaluates top alternative hospitals in parallel, and **Rerouting Recommendation** alert pushes instantaneously without overwriting the destination automatically.
4. **Human-in-the-Loop Approval**: Ambulance Operator / PHC Doctor / Command Center taps **Approve & Reroute** (`REROUTING`), receiving Hospital confirms ER intake (`IN_TRANSIT`), OSRM updates active corridor on all maps, followed by **Mark Arrived** (`ARRIVED`) and **Complete Admission** (`COMPLETED`).
