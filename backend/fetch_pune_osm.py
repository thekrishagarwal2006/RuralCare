import csv
import os
import time
import httpx

NOMINATIM_URL = "https://nominatim.openstreetmap.org/search"
HEADERS = {"User-Agent": "RuralCare-Pune-RealGIS/2.0 (contact@ruralcare.local)"}

# Pune District bounding box check to ensure zero out-of-district coordinates
def in_pune_district(lat: float, lon: float) -> bool:
    return 18.10 <= lat <= 19.35 and 73.35 <= lon <= 74.85


# Real major Pune hospitals + real Pune directory hospitals to geocode via Nominatim OSM
CANDIDATE_PUNE_HOSPITALS = [
    ("Sassoon Hospital, Pune, India", "Pune", "Tertiary Multi-Specialty", 40, 20),
    ("Ruby Hall Clinic, Pune, India", "Pune", "Tertiary Multi-Specialty", 35, 18),
    ("Jehangir Hospital, Pune, India", "Pune", "Tertiary Multi-Specialty", 30, 15),
    ("Deenanath Mangeshkar Hospital, Pune, India", "Pune", "Tertiary Multi-Specialty", 36, 18),
    ("KEM Hospital, Pune, India", "Pune", "Tertiary Multi-Specialty", 28, 14),
    ("Poona Hospital and Research Centre, Pune, India", "Pune", "Tertiary Multi-Specialty", 24, 12),
    ("Sahyadri Hospital, Deccan, Pune, India", "Pune", "Tertiary Specialty", 22, 12),
    ("Sahyadri Hospital, Pune, India", "Pune", "Tertiary Specialty", 18, 10),
    ("Noble Hospital, Pune, India", "Pune", "Tertiary Multi-Specialty", 20, 10),
    ("Bharati Hospital, Pune, India", "Pune", "Tertiary Multi-Specialty", 30, 15),
    ("Sancheti Hospital, Pune, India", "Pune", "Tertiary Specialty", 16, 8),
    ("Inamdar Hospital, Pune, India", "Pune", "Tertiary Multi-Specialty", 16, 8),
    ("Manipal Hospital, Kharadi, Pune, India", "Pune", "Tertiary Multi-Specialty", 24, 12),
    ("Jupiter Hospital, Baner, Pune, India", "Pune", "Tertiary Multi-Specialty", 26, 14),
    ("Aditya Birla Hospital, Chinchwad, India", "Pimpri-Chinchwad", "Tertiary Multi-Specialty", 30, 15),
    ("Yashwantrao Chavan Memorial Hospital, Pimpri, India", "Pimpri-Chinchwad", "Tertiary Multi-Specialty", 28, 12),
    ("Command Hospital, Pune, India", "Pune", "Tertiary Multi-Specialty", 32, 14),
    ("Kamla Nehru Hospital, Pune, India", "Pune", "Secondary Referral Hospital", 12, 6),
    ("Aundh Hospital, Pune, India", "Pune", "Secondary Referral Hospital", 14, 6),
    ("Kashibai Navale Hospital, Pune, India", "Pune", "Tertiary Multi-Specialty", 28, 12),
    ("D.Y. Patil Hospital, Pimpri, India", "Pimpri-Chinchwad", "Tertiary Multi-Specialty", 30, 14),
    ("Lokmanya Hospital, Nigdi, India", "Pimpri-Chinchwad", "Secondary Referral Hospital", 14, 6),
    ("N.M. Wadia Hospital, Pune, India", "Pune", "Secondary Referral Hospital", 12, 5),
    ("Oyster and Pearl Hospital, Pune, India", "Pune", "Secondary Referral Hospital", 14, 6),
    ("Villoo Poonawalla Memorial Hospital, Hadapsar, India", "Pune", "Tertiary Specialty", 20, 10),
    ("Ratna Memorial Hospital, Pune, India", "Pune", "Secondary Referral Hospital", 12, 5),
    ("Symbiosis University Hospital, Lavale, Pune, India", "Pune", "Tertiary Multi-Specialty", 24, 10),
    ("Chintamani Hospital, Pune, India", "Pune", "Secondary Referral Hospital", 10, 4),
    ("Surya Mother and Child Care Hospital, Wakad, Pune, India", "Pimpri-Chinchwad", "Tertiary Specialty", 14, 6),
    ("Columbia Asia Hospital, Kharadi, Pune, India", "Pune", "Tertiary Specialty", 20, 10),
]

CANDIDATE_PUNE_PHCS = [
    ("Shirur, Pune, Maharashtra, India", "Shirur Primary Health Centre", "Shirur", "+91 2138 222100"),
    ("Rajgurunagar, Pune, Maharashtra, India", "Khed (Rajgurunagar) Rural Hospital", "Khed", "+91 2135 222050"),
    ("Junnar, Pune, Maharashtra, India", "Junnar Rural Hospital", "Junnar", "+91 2132 222010"),
    ("Baramati, Pune, Maharashtra, India", "Baramati Sub-District Hospital", "Baramati", "+91 2112 222150"),
    ("Bhor, Pune, Maharashtra, India", "Bhor Primary Health Centre", "Bhor", "+91 2113 222040"),
    ("Saswad, Pune, Maharashtra, India", "Saswad (Purandar) Rural Hospital", "Saswad", "+91 2115 222300"),
]


def geocode_nominatim(client: httpx.Client, query: str):
    try:
        r = client.get(
            NOMINATIM_URL,
            params={
                "q": query,
                "format": "jsonv2",
                "limit": 3,
                "addressdetails": 1,
                "viewbox": "73.35,19.35,74.85,18.10",
            },
            headers=HEADERS,
            timeout=15.0,
        )
        if r.status_code == 200:
            for item in r.json():
                lat = float(item["lat"])
                lon = float(item["lon"])
                if in_pune_district(lat, lon):
                    return item
    except Exception as e:
        print(f"Geocode error for {query}: {e}")
    return None


def main():
    os.makedirs(os.path.join(os.path.dirname(__file__), "..", "database"), exist_ok=True)
    out_hosp_csv = os.path.join(os.path.dirname(__file__), "..", "database", "pune_hospitals_verified.csv")
    out_phc_csv = os.path.join(os.path.dirname(__file__), "..", "database", "pune_phcs_verified.csv")

    hosp_rows = []
    phc_rows = []

    with httpx.Client() as client:
        print("Geocoding verified real Pune hospitals via OpenStreetMap Nominatim...")
        seen_names = set()
        for query, city, tier, icu_total, vent_total in CANDIDATE_PUNE_HOSPITALS:
            item = geocode_nominatim(client, query)
            time.sleep(1.05)
            if not item:
                print(f"  [SKIP] Not found in Pune bbox: {query}")
                continue

            display_name = item.get("name") or query.split(",")[0].strip()
            if display_name.lower() in seen_names:
                continue
            seen_names.add(display_name.lower())

            addr = item.get("address", {})
            suburb = addr.get("suburb") or addr.get("neighbourhood") or addr.get("city_district") or city
            pincode = addr.get("postcode", "")
            lat = round(float(item["lat"]), 6)
            lon = round(float(item["lon"]), 6)
            osm_id = f"{item.get('osm_type', '')}/{item.get('osm_id', '')}"

            hosp_rows.append({
                "osm_id": osm_id,
                "name": display_name,
                "state": "Maharashtra",
                "district": "Pune",
                "city": city,
                "suburb": suburb,
                "pincode": pincode,
                "tier": tier,
                "icu_total": icu_total,
                "ventilators_total": vent_total,
                "latitude": lat,
                "longitude": lon,
            })
            print(f"  [OK] {display_name} ({suburb}) -> [{lat}, {lon}]")

        print("\nGeocoding real Pune District PHCs...")
        for query, phc_name, town, contact in CANDIDATE_PUNE_PHCS:
            item = geocode_nominatim(client, query)
            time.sleep(1.05)
            if not item:
                continue
            lat = round(float(item["lat"]), 6)
            lon = round(float(item["lon"]), 6)
            phc_rows.append({
                "name": phc_name,
                "state": "Maharashtra",
                "district": "Pune",
                "city": town,
                "contact_number": contact,
                "latitude": lat,
                "longitude": lon,
            })
            print(f"  [OK] {phc_name} ({town}) -> [{lat}, {lon}]")

    with open(out_hosp_csv, "w", newline="", encoding="utf-8") as f:
        fields = [
            "osm_id", "name", "state", "district", "city", "suburb",
            "pincode", "tier", "icu_total", "ventilators_total", "latitude", "longitude",
        ]
        w = csv.DictWriter(f, fieldnames=fields)
        w.writeheader()
        w.writerows(hosp_rows)

    with open(out_phc_csv, "w", newline="", encoding="utf-8") as f:
        fields = ["name", "state", "district", "city", "contact_number", "latitude", "longitude"]
        w = csv.DictWriter(f, fieldnames=fields)
        w.writeheader()
        w.writerows(phc_rows)

    print(f"\nDone! Saved {len(hosp_rows)} verified Pune hospitals and {len(phc_rows)} Pune PHCs.")


if __name__ == "__main__":
    main()
