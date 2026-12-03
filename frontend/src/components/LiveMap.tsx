import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  MapContainer,
  TileLayer,
  Marker,
  Popup,
  Polyline,
  Circle,
  CircleMarker,
  ZoomControl,
  useMap,
  useMapEvents,
} from 'react-leaflet';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { PHCCenter, Hospital, Ambulance } from '../types';
import { Navigation, Compass, Wifi, WifiOff, Clock, Layers } from 'lucide-react';

delete (L.Icon.Default.prototype as any)._getIconUrl;
L.Icon.Default.mergeOptions({
  iconRetinaUrl: 'https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon-2x.png',
  iconUrl: 'https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon.png',
  shadowUrl: 'https://unpkg.com/leaflet@1.9.4/dist/images/marker-shadow.png',
});

const createFacilityPin = (fillColor: string, innerLabel = '', scale = 1, activeRing = false) => {
  const width = Math.round(26 * scale);
  const height = Math.round(36 * scale);
  return L.divIcon({
    className: 'custom-facility-pin',
    html: `<div style="position:relative;width:${width}px;height:${height}px;filter:drop-shadow(0 2px 3px rgba(15,23,42,0.28));">
      <svg viewBox="0 0 28 38" width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg">
        <path d="M14 0C6.27 0 0 6.27 0 14c0 9.4 12.1 22.8 13.1 23.9a1.2 1.2 0 0 0 1.8 0C15.9 36.8 28 23.4 28 14 28 6.27 21.73 0 14 0z" fill="${fillColor}" stroke="${activeRing ? '#FFFFFF' : '#F8FAFC'}" stroke-width="${activeRing ? '2.2' : '1.5'}"/>
        <circle cx="14" cy="13.5" r="5.5" fill="#FFFFFF"/>
        ${innerLabel ? `<text x="14" y="16" text-anchor="middle" font-size="7.5" font-weight="700" fill="${fillColor}" font-family="Inter,system-ui,sans-serif">${innerLabel}</text>` : ''}
      </svg>
    </div>`,
    iconSize: [width, height],
    iconAnchor: [Math.round(width / 2), height],
    popupAnchor: [0, -height + 4],
  });
};

const hospitalCapablePin = createFacilityPin('#0D9488', 'H', 0.96);
const hospitalDestinationPin = createFacilityPin('#16324F', 'H', 1.18, true);
const hospitalAtRiskPin = createFacilityPin('#DC2626', '!', 1.22, true);
const hospitalLimitedPin = createFacilityPin('#64748B', 'H', 0.88);
const phcPin = createFacilityPin('#2563EB', 'P', 0.92);
const phcOriginPin = createFacilityPin('#0D9488', 'P', 1.12, true);

// Directional vector navigation puck (rotates smoothly in-place without recreating DOM on bearing changes)
const createDirectionalAmbulanceIcon = (connStatus = 'OFFLINE', initialHeading = 0) => {
  const fill =
    connStatus === 'ONLINE'
      ? '#16A34A'
      : connStatus === 'STALE'
      ? '#D97706'
      : connStatus === 'SIMULATED'
      ? '#2563EB'
      : '#64748B';

  return L.divIcon({
    className: 'custom-ambulance-marker',
    html: `<div style="position:relative;width:38px;height:38px;display:flex;align-items:center;justify-content:center;">
      <div style="position:absolute;inset:2px;border-radius:9999px;background:#FFFFFF;border:2.5px solid ${fill};box-shadow:0 3px 8px rgba(15,23,42,0.32);"></div>
      <div class="ambulance-heading-rotor" style="position:relative;transform:rotate(${Math.round(initialHeading)}deg);transition:transform 0.2s linear;width:22px;height:22px;display:flex;align-items:center;justify-content:center;will-change:transform;">
        <svg viewBox="0 0 24 24" width="20" height="20" xmlns="http://www.w3.org/2000/svg">
          <path d="M12 2L19 20L12 16.2L5 20L12 2Z" fill="${fill}" stroke="#16324F" stroke-width="1.2" stroke-linejoin="round"/>
        </svg>
      </div>
    </div>`,
    iconSize: [38, 38],
    iconAnchor: [19, 19],
    popupAnchor: [0, -18],
  });
};

export interface LiveMapTelemetry {
  distanceRemainingKm?: number;
  roadEtaMinutes?: number;
  trafficEtaMinutes?: number;
  speedKmh?: number;
  journeyDurationLabel?: string;
  referralStatus?: string;
  lastGpsUpdate?: string | null;
  accuracyMeters?: number | null;
  connectionStatus?: string;
}

export interface LiveMapLayerFilter {
  showPhcs: boolean;
  showHospitals: boolean;
  showAmbulances: boolean;
  onlyAvailableIcu: boolean;
  showOfflineAmbulances: boolean;
}

interface Props {
  phcs?: PHCCenter[];
  hospitals?: Hospital[];
  ambulances?: Ambulance[];
  activeRoute?: [number, number][];
  oldRoute?: [number, number][];
  completedRoute?: [number, number][];
  center?: [number, number];
  zoom?: number;
  originPhcId?: string;
  destinationHospitalId?: string;
  telemetry?: LiveMapTelemetry;
  defaultFollowAmbulance?: boolean;
  fitRouteOnLoad?: boolean;
  followAmbulanceExternal?: boolean;
  onFollowChange?: (follow: boolean) => void;
  fitTriggerExternal?: number;
  focusTarget?: { lat: number; lon: number; zoom?: number; ts: number } | null;
  onSelectHospital?: (hosp: Hospital) => void;
  onSelectAmbulance?: (amb: Ambulance) => void;
  enableLayerFilters?: boolean;
  compactTelemetryFooter?: boolean;
}

const MapViewportController: React.FC<{
  targetCenter?: [number, number];
  followAmbulance: boolean;
  activeRoute: [number, number][];
  fitTrigger: number;
  fitRouteOnLoad: boolean;
  focusTarget?: { lat: number; lon: number; zoom?: number; ts: number } | null;
  onUserInteract: () => void;
}> = ({
  targetCenter,
  followAmbulance,
  activeRoute,
  fitTrigger,
  fitRouteOnLoad,
  focusTarget,
  onUserInteract,
}) => {
  const map = useMap();
  const hasAutoFittedRef = useRef(false);
  const lastFitTriggerRef = useRef(0);
  const lastFocusTsRef = useRef(0);
  const lastPanAtRef = useRef(0);

  useMapEvents({
    dragstart: () => onUserInteract(),
    zoomstart: () => onUserInteract(),
  });

  useEffect(() => {
    if (activeRoute && activeRoute.length > 1) {
      const shouldFitManual = fitTrigger > lastFitTriggerRef.current;
      if (shouldFitManual || (fitRouteOnLoad && !hasAutoFittedRef.current)) {
        hasAutoFittedRef.current = true;
        lastFitTriggerRef.current = fitTrigger;
        const bounds = L.latLngBounds(activeRoute);
        map.fitBounds(bounds, { padding: [36, 36], maxZoom: 13, animate: true });
      }
    } else if (fitTrigger > lastFitTriggerRef.current) {
      lastFitTriggerRef.current = fitTrigger;
      map.setView([18.5204, 73.8567], 12, { animate: true });
    }
  }, [activeRoute, fitTrigger, fitRouteOnLoad, map]);

  useEffect(() => {
    if (!followAmbulance || !targetCenter || targetCenter[0] === 0 || targetCenter[1] === 0) {
      return;
    }
    const now = performance.now();
    const targetPt = map.latLngToContainerPoint(targetCenter);
    const centerPt = map.getSize().divideBy(2);
    const pxDist = targetPt.distanceTo(centerPt);
    // Avoid cancelling & restarting pan animations on rapid 100ms updates unless drifted enough or interval elapsed
    if (pxDist < 12 || (now - lastPanAtRef.current < 240 && pxDist < 80)) {
      return;
    }
    lastPanAtRef.current = now;
    map.panTo(targetCenter, { animate: true, duration: 0.25, easeLinearity: 0.5, noMoveStart: true });
  }, [followAmbulance, targetCenter?.[0], targetCenter?.[1], map]);

  useEffect(() => {
    if (focusTarget && focusTarget.ts > lastFocusTsRef.current) {
      lastFocusTsRef.current = focusTarget.ts;
      map.setView([focusTarget.lat, focusTarget.lon], focusTarget.zoom ?? Math.max(map.getZoom(), 14), {
        animate: true,
      });
    }
  }, [focusTarget, map]);

  return null;
};

const SmoothAmbulanceMarker: React.FC<{
  ambulance: Ambulance;
  onSelect?: (amb: Ambulance) => void;
}> = ({ ambulance, onSelect }) => {
  const markerRef = useRef<L.Marker | null>(null);
  // Freeze initial React-Leaflet position prop so React re-renders never snap marker.setLatLng() back
  const initialPosRef = useRef<[number, number]>([
    ambulance.current_latitude,
    ambulance.current_longitude,
  ]);
  const prevPosRef = useRef<[number, number]>([
    ambulance.current_latitude,
    ambulance.current_longitude,
  ]);
  const lastFixTimeRef = useRef<number>(performance.now());
  const rafRef = useRef<number | null>(null);

  const heading = ambulance.heading ?? ambulance.last_heading ?? 0;
  const speed = ambulance.speed ?? ambulance.last_speed ?? 0;
  const connStatus = ambulance.connection_status || 'OFFLINE';
  const headingRef = useRef(heading);
  headingRef.current = heading;

  const icon = useMemo(
    () => createDirectionalAmbulanceIcon(connStatus, headingRef.current),
    [connStatus]
  );

  // Rotate arrow in-place via DOM transform so Leaflet never destroys & recreates the marker element
  useEffect(() => {
    const el = markerRef.current?.getElement();
    const rotor = el?.querySelector('.ambulance-heading-rotor') as HTMLElement | null;
    if (rotor) {
      rotor.style.transform = `rotate(${Math.round(heading)}deg)`;
    }
  }, [heading, icon]);

  useEffect(() => {
    const marker = markerRef.current;
    const nextLat = ambulance.current_latitude;
    const nextLon = ambulance.current_longitude;

    if (!marker) {
      prevPosRef.current = [nextLat, nextLon];
      return;
    }

    if (rafRef.current) cancelAnimationFrame(rafRef.current);

    // Always interpolate from the marker's actual current on-screen position (never a stale start ref)
    const curLatLng = marker.getLatLng();
    const startLat = curLatLng ? curLatLng.lat : prevPosRef.current[0];
    const startLon = curLatLng ? curLatLng.lng : prevPosRef.current[1];

    const dLat = Math.abs(nextLat - startLat);
    const dLon = Math.abs(nextLon - startLon);

    if (dLat < 1e-7 && dLon < 1e-7) {
      prevPosRef.current = [nextLat, nextLon];
      return;
    }

    // Large coordinate jump (> ~5 km, e.g. simulation reset or unit switch): snap immediately
    if (dLat > 0.05 || dLon > 0.05) {
      marker.setLatLng([nextLat, nextLon]);
      prevPosRef.current = [nextLat, nextLon];
      lastFixTimeRef.current = performance.now();
      return;
    }

    const now = performance.now();
    const dtSinceLastFix = now - lastFixTimeRef.current;
    lastFixTimeRef.current = now;

    // Rapid updates (e.g. 100ms simulation ticks) use linear matching duration so there is zero snap-back
    const isRapid = dtSinceLastFix < 350;
    const durationMs = isRapid
      ? Math.max(85, Math.min(250, dtSinceLastFix))
      : Math.min(650, Math.max(250, dtSinceLastFix * 0.7));

    const startTime = now;

    const animate = (frameNow: number) => {
      const progress = Math.min(1, (frameNow - startTime) / durationMs);
      const eased = isRapid ? progress : 1 - Math.pow(1 - progress, 3);
      const curLat = startLat + (nextLat - startLat) * eased;
      const curLon = startLon + (nextLon - startLon) * eased;
      marker.setLatLng([curLat, curLon]);
      prevPosRef.current = [curLat, curLon];

      if (progress < 1) {
        rafRef.current = requestAnimationFrame(animate);
      } else {
        rafRef.current = null;
      }
    };

    rafRef.current = requestAnimationFrame(animate);
    return () => {
      if (rafRef.current) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, [ambulance.current_latitude, ambulance.current_longitude]);

  return (
    <>
      {ambulance.last_accuracy && ambulance.last_accuracy > 0 && ambulance.last_accuracy < 1000 && (
        <Circle
          center={[ambulance.current_latitude, ambulance.current_longitude]}
          radius={ambulance.last_accuracy}
          pathOptions={{
            color: '#2563EB',
            fillColor: '#2563EB',
            fillOpacity: 0.08,
            weight: 1,
          }}
        />
      )}
      <Marker
        ref={markerRef}
        position={initialPosRef.current}
        icon={icon}
        eventHandlers={onSelect ? { click: () => onSelect(ambulance) } : undefined}
      >
        <Popup>
          <div className="min-w-[230px] space-y-2 text-sm text-[#1E293B]">
            <div className="flex items-center justify-between gap-2">
              <h4 className="font-semibold text-base text-[#16324F]">{ambulance.vehicle_number}</h4>
              <span
                className={`text-xs font-semibold px-2 py-0.5 rounded border ${
                  connStatus === 'ONLINE'
                    ? 'bg-green-50 text-[#16A34A] border-green-200'
                    : connStatus === 'STALE'
                    ? 'bg-amber-50 text-[#D97706] border-amber-200'
                    : 'bg-slate-100 text-[#64748B] border-[#E2E8F0]'
                }`}
              >
                {connStatus}
              </span>
            </div>
            <p className="text-[#64748B]">
              Operator: <strong className="text-[#1E293B]">{ambulance.driver_name}</strong> ({ambulance.ambulance_type || 'ALS'})
            </p>
            <div className="bg-[#F5F7FA] p-2.5 rounded border border-[#E2E8F0] space-y-1 tabular-nums text-sm">
              <div>
                Speed: <strong>{Math.round(speed)} km/h</strong> • Bearing: <strong>{Math.round(heading)}°</strong>
              </div>
              {ambulance.last_accuracy !== null && ambulance.last_accuracy !== undefined && (
                <div>Accuracy: ±{Math.round(ambulance.last_accuracy)} m</div>
              )}
              {ambulance.last_location_at && (
                <div>Last Fix: {new Date(ambulance.last_location_at).toLocaleTimeString()}</div>
              )}
            </div>
            <a
              href={`tel:${ambulance.driver_phone}`}
              className="block w-full text-center font-medium bg-[#16324F] hover:bg-[#10253B] text-white py-2 px-3 rounded-md transition-colors text-sm"
            >
              Call Driver ({ambulance.driver_phone})
            </a>
          </div>
        </Popup>
      </Marker>
    </>
  );
};

export const LiveMap: React.FC<Props> = ({
  phcs = [],
  hospitals = [],
  ambulances = [],
  activeRoute = [],
  oldRoute = [],
  completedRoute = [],
  center = [18.5204, 73.8567],
  zoom = 12,
  originPhcId,
  destinationHospitalId,
  telemetry,
  defaultFollowAmbulance = false,
  fitRouteOnLoad = true,
  followAmbulanceExternal,
  onFollowChange,
  fitTriggerExternal,
  focusTarget,
  onSelectHospital,
  onSelectAmbulance,
  enableLayerFilters = false,
  compactTelemetryFooter = false,
}) => {
  const [followInternal, setFollowInternal] = useState<boolean>(defaultFollowAmbulance);
  const [fitTriggerInternal, setFitTriggerInternal] = useState<number>(0);
  const [layersOpen, setLayersOpen] = useState(false);
  const [layers, setLayers] = useState<LiveMapLayerFilter>({
    showPhcs: true,
    showHospitals: true,
    showAmbulances: true,
    onlyAvailableIcu: false,
    showOfflineAmbulances: true,
  });

  const followAmbulance =
    followAmbulanceExternal !== undefined ? followAmbulanceExternal : followInternal;
  const setFollow = (val: boolean) => {
    setFollowInternal(val);
    if (onFollowChange) onFollowChange(val);
  };

  const combinedFitTrigger = fitTriggerInternal + (fitTriggerExternal || 0);

  const primaryAmb = ambulances[0];
  const ambTargetCenter: [number, number] | undefined = primaryAmb
    ? [primaryAmb.current_latitude, primaryAmb.current_longitude]
    : undefined;

  const connStatus =
    telemetry?.connectionStatus || primaryAmb?.connection_status || 'OFFLINE';

  const visiblePhcs = useMemo(() => (layers.showPhcs ? phcs : []), [layers.showPhcs, phcs]);
  const visibleHospitals = useMemo(() => {
    if (!layers.showHospitals) return [];
    return hospitals.filter((h) => {
      if (!layers.onlyAvailableIcu) return true;
      return h.id === destinationHospitalId || (h.resources?.icu_available || 0) > 0;
    });
  }, [layers.showHospitals, layers.onlyAvailableIcu, hospitals, destinationHospitalId]);

  const visibleAmbulances = useMemo(() => {
    if (!layers.showAmbulances) return [];
    if (layers.showOfflineAmbulances) return ambulances;
    return ambulances.filter((a) => (a.connection_status || 'OFFLINE') !== 'OFFLINE');
  }, [layers.showAmbulances, layers.showOfflineAmbulances, ambulances]);

  return (
    <div className="relative z-0 isolate flex flex-col w-full h-full min-h-[340px] rounded-lg overflow-hidden border border-[#E2E8F0] bg-white">
      <div className="relative flex-1 min-h-[290px]">
        <MapContainer
          center={center}
          zoom={zoom}
          zoomControl={false}
          scrollWheelZoom={true}
          style={{ height: '100%', width: '100%' }}
        >
          <ZoomControl position="bottomright" />
          <MapViewportController
            targetCenter={ambTargetCenter}
            followAmbulance={followAmbulance}
            activeRoute={activeRoute}
            fitTrigger={combinedFitTrigger}
            fitRouteOnLoad={fitRouteOnLoad}
            focusTarget={focusTarget}
            onUserInteract={() => setFollow(false)}
          />
          <TileLayer
            attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
            url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
          />

          {/* PHCs */}
          {visiblePhcs.map((phc) => {
            const isOrigin = originPhcId === phc.id;
            return (
              <React.Fragment key={`phc-${phc.id}`}>
                <CircleMarker
                  center={[phc.latitude, phc.longitude]}
                  radius={4}
                  pathOptions={{
                    color: '#2563EB',
                    fillColor: '#2563EB',
                    fillOpacity: 0.85,
                    weight: 1.5,
                  }}
                />
                <Marker
                  position={[phc.latitude, phc.longitude]}
                  icon={isOrigin ? phcOriginPin : phcPin}
                >
                  <Popup>
                    <div className="text-sm text-[#1E293B] space-y-1.5 min-w-[200px]">
                      {isOrigin && (
                        <span className="inline-block text-xs font-semibold uppercase text-[#0D9488] bg-[#F0FDFA] border border-[#CCFBF1] px-2 py-0.5 rounded">
                          Origin PHC
                        </span>
                      )}
                      <h4 className="font-semibold text-base text-[#16324F]">{phc.name}</h4>
                      <p className="text-[#64748B]">District: {phc.district}</p>
                      <p className="text-[#16324F] font-medium">Tel: {phc.contact_number}</p>
                    </div>
                  </Popup>
                </Marker>
              </React.Fragment>
            );
          })}

          {/* Hospitals */}
          {visibleHospitals.map((hosp) => {
            const isDest = destinationHospitalId === hosp.id;
            const isAtRisk = isDest && telemetry?.referralStatus === 'AT_RISK';
            const isCapable =
              (hosp.resources?.icu_available || 0) > 0 && Boolean(hosp.resources?.oxygen_available);
            const icon = isAtRisk
              ? hospitalAtRiskPin
              : isDest
              ? hospitalDestinationPin
              : isCapable
              ? hospitalCapablePin
              : hospitalLimitedPin;
            const dotColor = isAtRisk ? '#DC2626' : isDest ? '#16324F' : isCapable ? '#0D9488' : '#64748B';

            return (
              <React.Fragment key={`hosp-${hosp.id}`}>
                <CircleMarker
                  center={[hosp.latitude, hosp.longitude]}
                  radius={isDest ? 6 : 4}
                  pathOptions={{
                    color: dotColor,
                    fillColor: dotColor,
                    fillOpacity: 0.9,
                    weight: 1.5,
                  }}
                />
                <Marker
                  position={[hosp.latitude, hosp.longitude]}
                  icon={icon}
                  eventHandlers={onSelectHospital ? { click: () => onSelectHospital(hosp) } : undefined}
                >
                  <Popup>
                    <div className="min-w-[235px] text-sm text-[#1E293B] space-y-2">
                      <div className="flex flex-wrap gap-1.5">
                        {isDest && (
                          <span className="text-xs font-semibold bg-[#EEF3F8] text-[#16324F] border border-[#D9E3EE] px-2 py-0.5 rounded">
                            Assigned Destination
                          </span>
                        )}
                        {hosp.is_demo && (
                          <span className="text-xs font-semibold bg-amber-50 text-[#D97706] border border-amber-200 px-2 py-0.5 rounded">
                            Demo Record
                          </span>
                        )}
                      </div>
                      <h4 className="font-semibold text-base text-[#16324F]">{hosp.name}</h4>
                      <p className="text-[#64748B]">
                        {hosp.tier} • {hosp.city || hosp.district}
                      </p>
                      {hosp.resources && (
                        <div className="bg-[#F5F7FA] p-2.5 rounded border border-[#E2E8F0] space-y-1 tabular-nums">
                          <div className="flex justify-between">
                            <span className="text-[#64748B]">ICU Beds:</span>
                            <strong className={hosp.resources.icu_available > 0 ? 'text-[#16A34A]' : 'text-[#DC2626]'}>
                              {hosp.resources.icu_available} / {hosp.resources.icu_total}
                            </strong>
                          </div>
                          <div className="flex justify-between">
                            <span className="text-[#64748B]">Ventilators:</span>
                            <strong className={hosp.resources.ventilators_available > 0 ? 'text-[#16A34A]' : 'text-[#D97706]'}>
                              {hosp.resources.ventilators_available} / {hosp.resources.ventilators_total}
                            </strong>
                          </div>
                          <div className="flex justify-between">
                            <span className="text-[#64748B]">Oxygen Supply:</span>
                            <strong className={hosp.resources.oxygen_available ? 'text-[#16A34A]' : 'text-[#DC2626]'}>
                              {hosp.resources.oxygen_available ? 'Available' : 'Depleted'}
                            </strong>
                          </div>
                        </div>
                      )}
                      <a
                        href={`tel:${hosp.contact_number}`}
                        className="block w-full text-center font-medium bg-[#16324F] hover:bg-[#10253B] text-white py-2 px-3 rounded-md transition-colors text-sm"
                      >
                        Call ER Desk ({hosp.contact_number})
                      </a>
                    </div>
                  </Popup>
                </Marker>
              </React.Fragment>
            );
          })}

          {/* Ambulances */}
          {visibleAmbulances.map((amb) => (
            <SmoothAmbulanceMarker
              key={`amb-${amb.id}`}
              ambulance={amb}
              onSelect={onSelectAmbulance}
            />
          ))}

          {/* Old Route Prior to Reroute */}
          {oldRoute.length > 1 && (
            <Polyline
              positions={oldRoute}
              pathOptions={{ color: '#DC2626', weight: 4, dashArray: '6, 8', opacity: 0.7 }}
            />
          )}

          {/* Completed GPS Trail */}
          {completedRoute.length > 1 && (
            <Polyline
              positions={completedRoute}
              pathOptions={{ color: '#16A34A', weight: 5, opacity: 0.8 }}
            />
          )}

          {/* Active OSRM Remaining Route */}
          {activeRoute.length > 1 && (
            <Polyline
              positions={activeRoute}
              pathOptions={{ color: '#2563EB', weight: 5, opacity: 0.9 }}
            />
          )}
        </MapContainer>

        {/* Top-Left Layer Controls (when enabled) */}
        {enableLayerFilters && (
          <div className="absolute top-3 left-3 z-[400] pointer-events-auto">
            <button
              type="button"
              onClick={() => setLayersOpen((v) => !v)}
              className="px-3 py-2 rounded-md text-sm font-medium bg-white border border-[#E2E8F0] shadow-sm text-[#1E293B] hover:bg-[#F5F7FA] flex items-center gap-1.5"
            >
              <Layers className="h-4 w-4 text-[#0D9488]" />
              Layers
            </button>

            {layersOpen && (
              <div className="mt-1.5 w-60 bg-white border border-[#E2E8F0] rounded-lg shadow-md p-3 space-y-2 text-sm text-[#1E293B]">
                {[
                  { key: 'showAmbulances' as const, label: 'Ambulances' },
                  { key: 'showHospitals' as const, label: 'Hospitals' },
                  { key: 'showPhcs' as const, label: 'PHC Centers' },
                  { key: 'onlyAvailableIcu' as const, label: 'Available ICU Only' },
                  { key: 'showOfflineAmbulances' as const, label: 'Include Offline Vehicles' },
                ].map((opt) => (
                  <label key={opt.key} className="flex items-center gap-2.5 cursor-pointer py-0.5">
                    <input
                      type="checkbox"
                      checked={layers[opt.key]}
                      onChange={(e) =>
                        setLayers((prev) => ({ ...prev, [opt.key]: e.target.checked }))
                      }
                      className="h-4 w-4 rounded border-[#E2E8F0] text-[#0D9488] focus:ring-[#0D9488]"
                    />
                    <span>{opt.label}</span>
                  </label>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Top-Right Compact Map Action Controls */}
        <div className="absolute top-3 right-3 left-3 z-[400] flex flex-wrap items-center justify-end gap-1.5 pointer-events-none">
          <button
            type="button"
            onClick={() => {
              setFollow(false);
              setFitTriggerInternal((n) => n + 1);
            }}
            className="pointer-events-auto px-2.5 sm:px-3 py-1.5 sm:py-2 rounded-md text-sm font-medium shadow-sm border bg-white text-[#1E293B] border-[#E2E8F0] hover:bg-[#F5F7FA]"
          >
            {activeRoute.length > 1 ? 'Fit Route' : 'Reset View'}
          </button>

          {primaryAmb && (
            <button
              type="button"
              onClick={() => setFollow(!followAmbulance)}
              className={`pointer-events-auto px-2.5 sm:px-3 py-1.5 sm:py-2 rounded-md text-sm font-medium shadow-sm border flex items-center gap-1.5 ${
                followAmbulance
                  ? 'bg-[#16324F] text-white border-[#16324F]'
                  : 'bg-white text-[#1E293B] border-[#E2E8F0] hover:bg-[#F5F7FA]'
              }`}
            >
              <Compass className="h-4 w-4" />
              {followAmbulance ? 'Following' : 'Follow GPS'}
            </button>
          )}

          <span
            className={`pointer-events-auto px-2.5 py-1.5 sm:py-2 rounded-md text-sm font-medium shadow-sm border flex items-center gap-1.5 ${
              connStatus === 'ONLINE'
                ? 'bg-green-50 text-[#16A34A] border-green-200'
                : connStatus === 'STALE'
                ? 'bg-amber-50 text-[#D97706] border-amber-200'
                : 'bg-white text-[#64748B] border-[#E2E8F0]'
            }`}
          >
            {connStatus === 'ONLINE' ? <Wifi className="h-4 w-4" /> : <WifiOff className="h-4 w-4" />}
            {connStatus}
          </span>
        </div>
      </div>

      {/* Telemetry Footer Strip */}
      {telemetry && !compactTelemetryFooter && (
        <div className="bg-[#F5F7FA] border-t border-[#E2E8F0] px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 text-sm text-[#1E293B] tabular-nums">
          <div className="flex flex-wrap items-center gap-4">
            {telemetry.distanceRemainingKm !== undefined && (
              <span>
                Remaining: <strong className="text-[#16324F]">{telemetry.distanceRemainingKm} km</strong>
              </span>
            )}
            {telemetry.roadEtaMinutes !== undefined && (
              <span>
                ETA: <strong className="text-[#1E293B]">{telemetry.roadEtaMinutes} min</strong>
                {telemetry.trafficEtaMinutes !== undefined &&
                  telemetry.trafficEtaMinutes !== telemetry.roadEtaMinutes && (
                    <span className="text-[#D97706] ml-1">
                      (Traffic ~{telemetry.trafficEtaMinutes} min)
                    </span>
                  )}
              </span>
            )}
            {telemetry.speedKmh !== undefined && (
              <span>
                Speed: <strong className="text-[#0D9488]">{Math.round(telemetry.speedKmh)} km/h</strong>
              </span>
            )}
            {telemetry.journeyDurationLabel && (
              <span className="inline-flex items-center gap-1 text-[#64748B]">
                <Clock className="h-4 w-4" />
                <strong className="text-[#1E293B]">{telemetry.journeyDurationLabel}</strong>
              </span>
            )}
          </div>

          <div className="flex items-center gap-3 text-sm text-[#64748B]">
            {telemetry.accuracyMeters !== null && telemetry.accuracyMeters !== undefined && (
              <span>±{Math.round(telemetry.accuracyMeters)} m</span>
            )}
            {telemetry.lastGpsUpdate && (
              <span>Fix: {new Date(telemetry.lastGpsUpdate).toLocaleTimeString()}</span>
            )}
            <span className="inline-flex items-center gap-1 text-[#0D9488] font-medium">
              <Navigation className="h-4 w-4" /> OSM / OSRM
            </span>
          </div>
        </div>
      )}
    </div>
  );
};
