import math
import httpx
from app.core.config import settings

def haversine_distance_km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    """Calculates the great circle distance between two points in kilometers."""
    R = 6371.0 # Earth's radius in km

    dlat = math.radians(lat2 - lat1)
    dlon = math.radians(lon2 - lon1)
    a = (math.sin(dlat / 2) ** 2 +
         math.cos(math.radians(lat1)) * math.cos(math.radians(lat2)) *
         math.sin(dlon / 2) ** 2)
    c = 2 * math.atan2(math.sqrt(a), math.sqrt(1 - a))
    distance = R * c
    return round(distance, 2)

def estimate_eta_minutes(distance_km: float, average_speed_kmh: float = 45.0) -> int:
    """Estimates emergency travel duration in minutes based on average ambulance speed."""
    if distance_km <= 0:
        return 1
    hours = distance_km / average_speed_kmh
    minutes = math.ceil(hours * 60)
    return max(1, minutes)

import logging
import time
from typing import Dict, Tuple

logger = logging.getLogger("ruralcare.geo_service")

# Lightweight 30-second quantized route cache to prevent redundant OSRM API calls
_ROUTE_CACHE: Dict[Tuple[float, float, float, float, bool], Tuple[float, dict]] = {}
_CACHE_TTL_SECONDS = 30.0


async def get_osrm_route(start_lat: float, start_lon: float, end_lat: float, end_lon: float, steps: bool = False):
    """Fetches real road distance, duration, and route polyline from OSRM with local fallback."""
    cache_key = (
        round(start_lat, 3),
        round(start_lon, 3),
        round(end_lat, 3),
        round(end_lon, 3),
        steps,
    )
    now = time.monotonic()
    cached = _ROUTE_CACHE.get(cache_key)
    if cached and (now - cached[0]) < _CACHE_TTL_SECONDS:
        return dict(cached[1])

    steps_param = "&steps=true" if steps else ""
    url = f"{settings.OSRM_SERVER_URL}/route/v1/driving/{start_lon},{start_lat};{end_lon},{end_lat}?overview=full&geometries=geojson{steps_param}"

    try:
        async with httpx.AsyncClient(timeout=2.5) as client:
            resp = await client.get(url)
            if resp.status_code == 200:
                data = resp.json()
                if data.get("routes") and len(data["routes"]) > 0:
                    route = data["routes"][0]
                    distance_km = round(route["distance"] / 1000.0, 2)
                    duration_min = max(1, math.ceil(route["duration"] / 60.0))
                    coordinates = route["geometry"]["coordinates"] # [[lon, lat], ...]
                    polyline = [[coord[1], coord[0]] for coord in coordinates] # [[lat, lon], ...]

                    result = {
                        "source": "osrm",
                        "distance_km": distance_km,
                        "eta_minutes": duration_min,
                        "polyline": polyline,
                        "duration_sec": round(route.get("duration", 0), 1),
                        "distance_m": round(route.get("distance", 0), 1),
                        "steps": route.get("legs", [{}])[0].get("steps", []) if steps else []
                    }
                    _ROUTE_CACHE[cache_key] = (now, result)
                    return dict(result)
    except Exception as e:
        logger.warning(f"[OSRM] Route request failed ({start_lat},{start_lon}) -> ({end_lat},{end_lon}): {e}. Using straight-line fallback.")

    dist_km = haversine_distance_km(start_lat, start_lon, end_lat, end_lon)
    eta_min = estimate_eta_minutes(dist_km)
    polyline = [[start_lat, start_lon], [end_lat, end_lon]]
    fallback_res = {
        "source": "fallback",
        "distance_km": dist_km,
        "eta_minutes": eta_min,
        "polyline": polyline,
        "duration_sec": eta_min * 60,
        "distance_m": dist_km * 1000,
        "steps": []
    }
    _ROUTE_CACHE[cache_key] = (now, fallback_res)
    return dict(fallback_res)
