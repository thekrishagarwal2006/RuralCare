# RuralCare Field Mobile App & Background GPS Guide (Step 3)

## 1. Installable PWA + Screen Wake Lock (Already Built-In)
The web frontend now ships as an installable Progressive Web App (`manifest.webmanifest` + `sw.js`) with **Screen Wake Lock API** support inside [AmbulanceDashboard.tsx](file:///c:/Users/yogit/OneDrive/Desktop/EDI%20Project/frontend/src/pages/ambulance/AmbulanceDashboard.tsx):
- When the driver taps **Start Journey (Live GPS)** over HTTPS, `navigator.wakeLock.request('screen')` keeps the smartphone display awake so browser Geolocation continues streaming without sleeping.
- Drivers on Android Chrome or iOS Safari can tap **Add to Home Screen / Install RuralCare** to launch full-screen as an app.

---

## 2. Building Native Android APK with Background GPS (Capacitor)
For production ambulances where drivers lock the screen or switch to Google Maps navigation, package `frontend/dist` with Capacitor:

```powershell
cd frontend
npm install @capacitor/core @capacitor/cli @capacitor/android @capacitor-community/background-geolocation @capacitor/push-notifications
npm run build
npx cap init RuralCare in.ruralcare.app --web-dir=dist
npx cap add android
npx cap sync android
npx cap open android
```

### Required `android/app/src/main/AndroidManifest.xml` Permissions
- `ACCESS_FINE_LOCATION` & `ACCESS_COARSE_LOCATION`
- `ACCESS_BACKGROUND_LOCATION`
- `FOREGROUND_SERVICE` & `FOREGROUND_SERVICE_LOCATION`
- `POST_NOTIFICATIONS` (for FCM rerouting alerts)

### Environment Variable for Native App
When building the Android APK, point `VITE_API_URL` to your HTTPS domain before `npm run build`:
```powershell
$env:VITE_API_URL="https://app.ruralcare.in/api/v1"
$env:VITE_ENABLE_DEMO_PRESETS="false"
npm run build
npx cap sync android
```
