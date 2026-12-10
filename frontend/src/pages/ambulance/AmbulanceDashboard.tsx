import React, { useEffect, useState, useRef, useCallback, useMemo } from 'react';
import {
  Truck,
  CheckCircle2,
  ShieldAlert,
  Clock,
  Play,
  Pause,
  Square,
  Flag,
  Wifi,
  WifiOff,
  AlertTriangle,
  FlaskConical,
  XCircle,
  Compass,
  MapPin,
  Maximize2,
  ChevronDown,
  ChevronUp,
  Phone,
  Volume2,
  VolumeX,
  Navigation,
} from 'lucide-react';
import { GoldenHourBadge, SbarHandoverCard } from '../../components/ClinicalInsights';
import { CompletedRecordsPanel } from '../../components/CompletedRecordsPanel';
import { useAuth } from '../../contexts/AuthContext';
import { ambulanceApi, hospitalApi, reroutingApi, referralApi } from '../../services/api';
import {
  Ambulance,
  AmbulanceLocationPoint,
  Hospital,
  RerouteEvaluationResult,
  Referral,
} from '../../types';
import { StatusBadge } from '../../components/StatusBadge';
import { LiveMap } from '../../components/LiveMap';
import { useWebSocketContext } from '../../contexts/WebSocketContext';
import {
  calculateBearing,
  calculateCumulativeDistances,
  interpolatePolylinePosition,
  haversineDistanceKm,
  haversineDistanceMeters,
  minDistanceToPolylineMeters,
  extractLatestContiguousTrail,
  formatDuration,
} from '../../utils/geo';
import { Button, Card, ConfirmDialog, DashboardSkeleton } from '../../components/ui';

const STORAGE_QUEUE_PREFIX = 'ruralcare_gps_queue_';

export const AmbulanceDashboard: React.FC = () => {
  const { user } = useAuth();
  const { lastEvent, isConnected: wsConnected, reconnectVersion } = useWebSocketContext();

  const [allAmbulances, setAllAmbulances] = useState<Ambulance[]>([]);
  const defaultAmbId = user?.associated_entity_id || 'amb-1001';
  const [selectedAmbId, setSelectedAmbId] = useState<string>(defaultAmbId);

  const [ambulance, setAmbulance] = useState<Ambulance | null>(null);
  const [hospitals, setHospitals] = useState<Hospital[]>([]);
  const [activeReferral, setActiveReferral] = useState<Referral | null>(null);
  const [rerouteRecommendation, setRerouteRecommendation] =
    useState<RerouteEvaluationResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [actionBusy, setActionBusy] = useState(false);

  const [trackingState, setTrackingState] = useState<'IDLE' | 'TRACKING' | 'PAUSED'>('IDLE');
  const [gpsError, setGpsError] = useState<string | null>(null);
  const [gpsAccuracy, setGpsAccuracy] = useState<number | null>(null);
  const [lastGpsTime, setLastGpsTime] = useState<string | null>(null);
  const [networkOnline, setNetworkOnline] = useState<boolean>(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [queuedPointsCount, setQueuedPointsCount] = useState<number>(0);
  const [journeyStartMs, setJourneyStartMs] = useState<number | null>(null);
  const [elapsedSec, setElapsedSec] = useState<number>(0);
  const [wakeLockActive, setWakeLockActive] = useState<boolean>(false);
  const [voiceAlertsEnabled, setVoiceAlertsEnabled] = useState<boolean>(true);
  const wakeLockRef = useRef<any>(null);

  const speakDriverAlert = useCallback(
    (message: string) => {
      if (!voiceAlertsEnabled || typeof window === 'undefined' || !('speechSynthesis' in window)) {
        return;
      }
      try {
        window.speechSynthesis.cancel();
        const utter = new SpeechSynthesisUtterance(message);
        utter.rate = 1.0;
        utter.pitch = 1.0;
        window.speechSynthesis.speak(utter);
      } catch {
        // Ignore speech synthesis errors on restricted devices
      }
    },
    [voiceAlertsEnabled]
  );

  const [followAmbulance, setFollowAmbulance] = useState<boolean>(true);
  const [fitTrigger, setFitTrigger] = useState<number>(0);
  const [focusTarget, setFocusTarget] = useState<{
    lat: number;
    lon: number;
    zoom?: number;
    ts: number;
  } | null>(null);

  const [routePolyline, setRoutePolyline] = useState<[number, number][]>([]);
  const [oldRoutePolyline, setOldRoutePolyline] = useState<[number, number][]>([]);
  const [completedPolyline, setCompletedPolyline] = useState<[number, number][]>([]);
  const [osrmSource, setOsrmSource] = useState<string>('osrm');
  const [distanceRemainingKm, setDistanceRemainingKm] = useState<number>(0);
  const [roadEtaMin, setRoadEtaMin] = useState<number>(0);
  const [trafficEtaMin, setTrafficEtaMin] = useState<number>(0);

  const [confirmAction, setConfirmAction] = useState<
    'STOP' | 'COMPLETE' | 'APPROVE_REROUTE' | 'REJECT_REROUTE' | null
  >(null);
  const [rerouteTargetId, setRerouteTargetId] = useState<string | undefined>(undefined);

  const [showStationaryDrawer, setShowStationaryDrawer] = useState(false);
  const [isSimulating, setIsSimulating] = useState(false);
  const [simulationSpeed, setSimulationSpeed] = useState<number>(5);
  const [simCumDistances, setSimCumDistances] = useState<number[]>([]);
  const simDistanceRef = useRef<number>(0);
  const simTickRef = useRef<number>(0);

  const watchIdRef = useRef<number | null>(null);
  const lastUploadedAtRef = useRef<number>(0);
  const lastGpsFixRef = useRef<{ lat: number; lon: number; ts: number } | null>(null);
  const lastRoutedDestRef = useRef<string | null>(null);
  const routePolylineRef = useRef<[number, number][]>([]);
  routePolylineRef.current = routePolyline;
  const activeReferralRef = useRef<Referral | null>(null);
  activeReferralRef.current = activeReferral;
  const ambulanceRef = useRef<Ambulance | null>(null);
  ambulanceRef.current = ambulance;

  const isSecureContextOk =
    typeof window !== 'undefined'
      ? window.isSecureContext ||
        window.location.hostname === 'localhost' ||
        window.location.hostname === '127.0.0.1'
      : true;

  const readOfflineQueue = (ambId: string): AmbulanceLocationPoint[] => {
    try {
      const raw = localStorage.getItem(`${STORAGE_QUEUE_PREFIX}${ambId}`);
      return raw ? JSON.parse(raw) : [];
    } catch {
      return [];
    }
  };

  const writeOfflineQueue = (ambId: string, queue: AmbulanceLocationPoint[]) => {
    try {
      localStorage.setItem(`${STORAGE_QUEUE_PREFIX}${ambId}`, JSON.stringify(queue));
      setQueuedPointsCount(queue.length);
    } catch {
      // Ignore storage quota errors cleanly
    }
  };

  const flushOfflineQueue = useCallback(async (ambId: string) => {
    const queue = readOfflineQueue(ambId);
    if (!queue.length || !navigator.onLine) return;
    try {
      await ambulanceApi.syncLocationBatch(ambId, queue);
      writeOfflineQueue(ambId, []);
    } catch {
      // Retry when connectivity stabilizes
    }
  }, []);

  const fetchRouteIfNeeded = useCallback(
    async (
      ambId: string,
      curLat: number,
      curLon: number,
      destHosp?: Hospital | null,
      force = false
    ) => {
      const destId = destHosp?.id || 'default';
      const existingPoly = routePolylineRef.current;

      if (!force && existingPoly.length > 1 && lastRoutedDestRef.current === destId) {
        const deviationM = minDistanceToPolylineMeters(curLat, curLon, existingPoly);
        if (deviationM < 200) {
          if (destHosp) {
            const remKm = haversineDistanceKm(curLat, curLon, destHosp.latitude, destHosp.longitude);
            setDistanceRemainingKm(Number(remKm.toFixed(2)));
          }
          return;
        }
      }

      try {
        const params = destHosp
          ? {
              start_lat: curLat,
              start_lon: curLon,
              end_lat: destHosp.latitude,
              end_lon: destHosp.longitude,
            }
          : undefined;
        const routeRes = await ambulanceApi.getRoute(ambId, params);
        if (routeRes.polyline && routeRes.polyline.length > 1) {
          setRoutePolyline(routeRes.polyline);
          setSimCumDistances(calculateCumulativeDistances(routeRes.polyline));
          setOsrmSource(routeRes.source);
          setDistanceRemainingKm(routeRes.distance_km);
          setRoadEtaMin(routeRes.eta_minutes);
          setTrafficEtaMin(
            routeRes.traffic_eta_minutes ??
              Math.max(routeRes.eta_minutes, Math.round(routeRes.eta_minutes * 1.15))
          );
          lastRoutedDestRef.current = destId;
        }
      } catch (err) {
        console.error('Failed to fetch OSRM route:', err);
      }
    },
    []
  );

  const loadData = useCallback(async () => {
    try {
      const [ambData, allAmbs, hosps, refData, history] = await Promise.all([
        ambulanceApi.getAmbulance(selectedAmbId),
        ambulanceApi.getAmbulances(),
        hospitalApi.getHospitals(true, { state: 'Maharashtra', district: 'Pune' }),
        referralApi.getActiveForAmbulance(selectedAmbId),
        ambulanceApi.getLocationHistory(selectedAmbId, 200).catch(() => []),
      ]);
      setAmbulance(ambData);
      setAllAmbulances(allAmbs);
      setHospitals(hosps);
      setActiveReferral(refData);
      setGpsAccuracy(ambData.last_accuracy ?? null);
      setLastGpsTime(ambData.last_location_at ?? null);

      if (refData?.hospital && history.length > 0) {
        setCompletedPolyline(extractLatestContiguousTrail(history));
      } else {
        setCompletedPolyline([]);
      }
      setQueuedPointsCount(readOfflineQueue(selectedAmbId).length);

      if (refData?.status === 'AT_RISK') {
        const decs = await reroutingApi.getHistory(refData.id).catch(() => []);
        const pending = decs.find((d: any) => d.approval_status === 'PENDING_APPROVAL');
        if (pending && pending.recommended_hospital_id) {
          const recHosp = hosps.find((h) => h.id === pending.recommended_hospital_id);
          setRerouteRecommendation({
            decision_id: pending.id,
            referral_id: refData.id,
            referral_code: refData.referral_code,
            decision: pending.decision,
            reason: pending.reason,
            current_hospital_id: pending.current_hospital_id,
            current_hospital_name: refData.hospital?.name || 'Current Hospital',
            current_hospital_eta: pending.current_hospital_eta || roadEtaMin,
            recommended_hospital_id: pending.recommended_hospital_id,
            recommended_hospital_name: recHosp?.name || 'Alternative Hospital',
            recommended_hospital_eta: pending.recommended_hospital_eta,
            status: refData.status,
            approval_status: pending.approval_status,
            hospital_confirmed: pending.hospital_confirmed,
          });
        }
      } else {
        setRerouteRecommendation(null);
      }

      if (refData?.hospital) {
        await fetchRouteIfNeeded(
          selectedAmbId,
          ambData.current_latitude,
          ambData.current_longitude,
          refData.hospital,
          routePolylineRef.current.length === 0
        );
      } else {
        setRoutePolyline([]);
        setOldRoutePolyline([]);
        setDistanceRemainingKm(0);
        setRoadEtaMin(0);
        setTrafficEtaMin(0);
        lastRoutedDestRef.current = null;
      }
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  }, [selectedAmbId, fetchRouteIfNeeded]);

  useEffect(() => {
    setLoading(true);
    setRoutePolyline([]);
    setCompletedPolyline([]);
    simDistanceRef.current = 0;
    lastRoutedDestRef.current = null;
    loadData();
  }, [selectedAmbId, loadData]);

  useEffect(() => {
    const handleOnline = () => {
      setNetworkOnline(true);
      flushOfflineQueue(selectedAmbId);
    };
    const handleOffline = () => setNetworkOnline(false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [selectedAmbId, flushOfflineQueue]);

  useEffect(() => {
    if (reconnectVersion > 0) {
      flushOfflineQueue(selectedAmbId);
      loadData();
    }
  }, [reconnectVersion, selectedAmbId, flushOfflineQueue, loadData]);

  useEffect(() => {
    if (trackingState !== 'TRACKING' && !isSimulating) return;
    if (!journeyStartMs) setJourneyStartMs(Date.now());
    const id = setInterval(() => {
      if (journeyStartMs) {
        setElapsedSec(Math.floor((Date.now() - journeyStartMs) / 1000));
      }
    }, 1000);
    return () => clearInterval(id);
  }, [trackingState, isSimulating, journeyStartMs]);

  useEffect(() => {
    if (!lastEvent) return;
    const { event_type, data } = lastEvent;

    if (event_type === 'REROUTE_RECOMMENDED' && data) {
      if (!activeReferralRef.current || data.referral_id === activeReferralRef.current.id) {
        setRerouteRecommendation(data);
        speakDriverAlert(
          `Attention driver. Reroute recommended${data.recommended_hospital_name ? ` to ${data.recommended_hospital_name}` : ''}.`
        );
        if (data.polyline && data.polyline.length > 1) {
          if (routePolylineRef.current.length > 1) {
            setOldRoutePolyline(routePolylineRef.current);
          }
          setRoutePolyline(data.polyline);
        }
      }
    } else if (event_type === 'RESOURCE_CHANGED' && data?.hospital_id) {
      setHospitals((prev) =>
        prev.map((h) =>
          h.id === data.hospital_id && h.resources
            ? {
                ...h,
                resources: {
                  ...h.resources,
                  icu_available: data.icu_available ?? h.resources.icu_available,
                  ventilators_available: data.ventilators_available ?? h.resources.ventilators_available,
                  oxygen_available: data.oxygen_available ?? h.resources.oxygen_available,
                },
              }
            : h
        )
      );
    } else if (
      [
        'REFERRAL_ACCEPTED',
        'HOSPITAL_ACCEPTED',
        'AMBULANCE_ASSIGNED',
        'REROUTE_ACCEPTED',
        'REROUTE_REJECTED',
        'REFERRAL_COMPLETED',
        'DESTINATION_RESOURCE_RISK',
        'REFERRAL_STATUS_CHANGED',
        'REROUTE_HOSPITAL_CONFIRMED',
      ].includes(event_type)
    ) {
      if (event_type === 'REROUTE_ACCEPTED') {
        speakDriverAlert('Reroute approved. Destination updated. Follow the new route.');
      } else if (event_type === 'DESTINATION_RESOURCE_RISK') {
        speakDriverAlert('Alert. Destination hospital resource depleted. Checking alternate hospitals.');
      }
      loadData();
    }
  }, [lastEvent, loadData, speakDriverAlert]);

  const submitRealGpsFix = useCallback(
    async (pos: GeolocationPosition, forcePush = false) => {
      const { latitude, longitude, speed, heading, accuracy } = pos.coords;
      const fixIso = new Date(pos.timestamp || Date.now()).toISOString();
      const nowMs = Date.now();

      const prev = lastGpsFixRef.current;
      // Ignore coarse cell-tower fixes (>120m) once we already have a locked GPS fix
      if (!forcePush && prev && accuracy && accuracy > 120) {
        setGpsAccuracy(accuracy);
        return;
      }
      let speedKmh = speed !== null && speed !== undefined && !isNaN(speed) ? speed * 3.6 : 0;
      let computedHeading =
        heading !== null && heading !== undefined && !isNaN(heading) ? heading : 0;
      let movedMeters = Infinity;

      if (prev) {
        movedMeters = haversineDistanceMeters(prev.lat, prev.lon, latitude, longitude);
        const dtSec = Math.max(0.5, (nowMs - prev.ts) / 1000);
        if ((speed === null || speed === undefined) && movedMeters > 2) {
          speedKmh = (movedMeters / dtSec) * 3.6;
        }
        if ((heading === null || heading === undefined || isNaN(heading)) && movedMeters > 3) {
          computedHeading = calculateBearing(prev.lat, prev.lon, latitude, longitude);
        } else if (ambulanceRef.current?.heading !== undefined && movedMeters <= 3) {
          computedHeading = ambulanceRef.current.heading;
        }
      }

      lastGpsFixRef.current = { lat: latitude, lon: longitude, ts: nowMs };
      setGpsAccuracy(accuracy);
      setLastGpsTime(fixIso);
      setGpsError(null);

      setAmbulance((prevAmb) =>
        prevAmb
          ? {
              ...prevAmb,
              current_latitude: latitude,
              current_longitude: longitude,
              heading: computedHeading,
              speed: speedKmh,
              last_speed: speedKmh,
              last_heading: computedHeading,
              last_accuracy: accuracy,
              last_location_at: fixIso,
              connection_status: 'ONLINE',
            }
          : null
      );

      if (movedMeters > 4 || completedPolyline.length === 0) {
        setCompletedPolyline((prevTrail) => {
          if (prevTrail.length > 0) {
            const [lastLat, lastLon] = prevTrail[prevTrail.length - 1];
            if (haversineDistanceMeters(lastLat, lastLon, latitude, longitude) > 500) {
              // Discontinuous jump (e.g. switching from simulation to live GPS): start fresh trail
              return [[latitude, longitude]];
            }
          }
          return [...prevTrail.slice(-250), [latitude, longitude]];
        });
      }

      const msSinceUpload = nowMs - lastUploadedAtRef.current;
      if (!forcePush && msSinceUpload < 2500 && movedMeters < 25) {
        return;
      }
      lastUploadedAtRef.current = nowMs;

      if (!navigator.onLine) {
        const q = readOfflineQueue(selectedAmbId);
        q.push({
          latitude,
          longitude,
          speed: Number(speedKmh.toFixed(1)),
          heading: Number(computedHeading.toFixed(1)),
          accuracy,
          is_simulated: false,
          timestamp: fixIso,
        });
        writeOfflineQueue(selectedAmbId, q);
        return;
      }

      try {
        await ambulanceApi.updateLocation(
          selectedAmbId,
          latitude,
          longitude,
          Number(speedKmh.toFixed(1)),
          Number(computedHeading.toFixed(1)),
          accuracy,
          fixIso,
          false
        );
        await fetchRouteIfNeeded(
          selectedAmbId,
          latitude,
          longitude,
          activeReferralRef.current?.hospital || null,
          false
        );
      } catch {
        const q = readOfflineQueue(selectedAmbId);
        q.push({
          latitude,
          longitude,
          speed: Number(speedKmh.toFixed(1)),
          heading: Number(computedHeading.toFixed(1)),
          accuracy,
          is_simulated: false,
          timestamp: fixIso,
        });
        writeOfflineQueue(selectedAmbId, q);
      }
    },
    [selectedAmbId, completedPolyline.length, fetchRouteIfNeeded]
  );

  const acquireWakeLock = useCallback(async () => {
    try {
      if ('wakeLock' in navigator && (navigator as any).wakeLock) {
        wakeLockRef.current = await (navigator as any).wakeLock.request('screen');
        setWakeLockActive(true);
        wakeLockRef.current.addEventListener('release', () => setWakeLockActive(false));
      }
    } catch {
      setWakeLockActive(false);
    }
  }, []);

  const releaseWakeLock = useCallback(async () => {
    try {
      if (wakeLockRef.current) {
        await wakeLockRef.current.release();
        wakeLockRef.current = null;
      }
    } catch {
      // Ignore
    } finally {
      setWakeLockActive(false);
    }
  }, []);

  const stopGpsWatcherOnly = () => {
    if (watchIdRef.current !== null && 'geolocation' in navigator) {
      navigator.geolocation.clearWatch(watchIdRef.current);
      watchIdRef.current = null;
    }
  };

  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === 'visible' && trackingState === 'TRACKING') {
        acquireWakeLock();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      stopGpsWatcherOnly();
      releaseWakeLock();
    };
  }, [trackingState, acquireWakeLock, releaseWakeLock]);

  const handleStartJourney = async () => {
    if (!('geolocation' in navigator)) {
      setGpsError('Browser Geolocation API is unavailable on this device.');
      return;
    }
    if (!isSecureContextOk) {
      setGpsError('Live GPS requires HTTPS (https://). Open the deployed HTTPS URL on mobile.');
      return;
    }

    if (isSimulating || trackingState === 'IDLE') {
      simDistanceRef.current = 0;
      setCompletedPolyline([]);
    }
    setIsSimulating(false);
    setGpsError(null);
    if (!journeyStartMs) setJourneyStartMs(Date.now());
    setTrackingState('TRACKING');
    setFollowAmbulance(true);
    acquireWakeLock();

    try {
      await ambulanceApi.controlJourney(selectedAmbId, 'start');
    } catch {
      // Offline resilient
    }

    stopGpsWatcherOnly();
    lastUploadedAtRef.current = 0;

    watchIdRef.current = navigator.geolocation.watchPosition(
      (pos) => submitRealGpsFix(pos, false),
      (err) => {
        if (err.code === err.PERMISSION_DENIED) {
          setGpsError('Location permission denied. Enable device GPS permission and retry.');
          setTrackingState('IDLE');
          stopGpsWatcherOnly();
          releaseWakeLock();
        } else if (err.code === err.POSITION_UNAVAILABLE) {
          setGpsError('GPS position unavailable. Move outdoors or verify location services.');
        } else if (err.code === err.TIMEOUT) {
          setGpsError('GPS fix timed out — retrying satellite lock.');
        }
      },
      { enableHighAccuracy: true, maximumAge: 2000, timeout: 10000 }
    );
  };

  const handlePauseTracking = async () => {
    stopGpsWatcherOnly();
    releaseWakeLock();
    setTrackingState('PAUSED');
    try {
      await ambulanceApi.controlJourney(selectedAmbId, 'pause');
      setAmbulance((prev) => (prev ? { ...prev, connection_status: 'PAUSED' } : null));
    } catch {
      // Ignore offline
    }
  };

  const handleMarkArrived = async () => {
    setActionBusy(true);
    try {
      stopGpsWatcherOnly();
      releaseWakeLock();
      setIsSimulating(false);
      setTrackingState('IDLE');
      await ambulanceApi.controlJourney(selectedAmbId, 'arrive');
      await loadData();
    } catch (err: any) {
      alert(err?.response?.data?.detail || 'Failed to report arrival');
    } finally {
      setActionBusy(false);
    }
  };

  const executeConfirmedAction = async () => {
    if (!confirmAction) return;
    setActionBusy(true);
    try {
      if (confirmAction === 'STOP') {
        stopGpsWatcherOnly();
        releaseWakeLock();
        setIsSimulating(false);
        setTrackingState('IDLE');
        setJourneyStartMs(null);
        setElapsedSec(0);
        await ambulanceApi.controlJourney(selectedAmbId, 'stop').catch(() => {});
        setAmbulance((prev) => (prev ? { ...prev, connection_status: 'OFFLINE' } : null));
      } else if (confirmAction === 'COMPLETE' && activeReferral) {
        stopGpsWatcherOnly();
        releaseWakeLock();
        setIsSimulating(false);
        setTrackingState('IDLE');
        await referralApi.completeReferral(activeReferral.id);
        setRerouteRecommendation(null);
        setRoutePolyline([]);
        setOldRoutePolyline([]);
        setCompletedPolyline([]);
        await loadData();
      } else if (confirmAction === 'APPROVE_REROUTE' && activeReferral) {
        const recId = rerouteTargetId || rerouteRecommendation?.recommended_hospital_id;
        if (recId) {
          if (routePolyline.length > 1) setOldRoutePolyline(routePolyline);
          await reroutingApi.approve(activeReferral.id, recId, false);
          setRerouteRecommendation(null);
          lastRoutedDestRef.current = null;
          await loadData();
        }
      } else if (confirmAction === 'REJECT_REROUTE' && activeReferral) {
        await reroutingApi.reject(
          activeReferral.id,
          rerouteRecommendation?.recommended_hospital_id,
          'Declined by ambulance crew'
        );
        setRerouteRecommendation(null);
        await loadData();
      }
      setConfirmAction(null);
      setRerouteTargetId(undefined);
    } catch (err: any) {
      alert(err?.response?.data?.detail || 'Action failed');
    } finally {
      setActionBusy(false);
    }
  };

  useEffect(() => {
    if (!isSimulating || routePolyline.length < 2) return;
    const totalMeters =
      simCumDistances.length > 0 ? simCumDistances[simCumDistances.length - 1] : 0;
    if (totalMeters <= 0) return;

    const timer = setInterval(() => {
      const stepMeters = ((60 * 1000) / 3600) * 0.1 * simulationSpeed;
      const nextDist = Math.min(totalMeters, simDistanceRef.current + stepMeters);
      simDistanceRef.current = nextDist;
      const pos = interpolatePolylinePosition(routePolyline, simCumDistances, nextDist);

      setAmbulance((prevAmb) =>
        prevAmb
          ? {
              ...prevAmb,
              current_latitude: pos.latitude,
              current_longitude: pos.longitude,
              heading: pos.heading,
              speed: 60,
              connection_status: 'SIMULATED',
            }
          : null
      );
      setCompletedPolyline(pos.completedPath);
      setDistanceRemainingKm(Number(Math.max(0, (totalMeters - nextDist) / 1000).toFixed(2)));

      simTickRef.current += 1;
      if (simTickRef.current % 15 === 0) {
        ambulanceApi
          .updateLocation(
            selectedAmbId,
            pos.latitude,
            pos.longitude,
            60,
            pos.heading,
            15,
            new Date().toISOString(),
            true
          )
          .catch(() => {});
      }
      if (pos.isFinished) {
        setIsSimulating(false);
      }
    }, 100);

    return () => clearInterval(timer);
  }, [isSimulating, simulationSpeed, routePolyline, simCumDistances, selectedAmbId]);

  const recHospitalObj = useMemo(() => {
    if (!rerouteRecommendation?.recommended_hospital_id) return null;
    return hospitals.find((h) => h.id === rerouteRecommendation.recommended_hospital_id) || null;
  }, [rerouteRecommendation?.recommended_hospital_id, hospitals]);

  if (loading && !ambulance) {
    return (
      <div className="max-w-7xl mx-auto p-4">
        <DashboardSkeleton />
      </div>
    );
  }

  const displayedSpeed = ambulance?.speed ?? ambulance?.last_speed ?? 0;
  const connStatus =
    trackingState === 'TRACKING'
      ? 'ONLINE'
      : isSimulating
      ? 'SIMULATED'
      : ambulance?.connection_status || 'OFFLINE';

  const destHosp =
    activeReferral?.hospital || hospitals.find((h) => h.id === activeReferral?.assigned_hospital_id);

  return (
    <div className="max-w-7xl mx-auto px-3 sm:px-5 py-4 space-y-4">
      {rerouteRecommendation && rerouteRecommendation.recommended_hospital_id && (
        <div
          role="alert"
          className="bg-red-50 border-2 border-[#DC2626] rounded-lg p-4 sm:p-5 shadow-md space-y-3"
        >
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <ShieldAlert className="h-5 w-5 text-[#DC2626] shrink-0" />
                <span className="text-base font-semibold text-[#991B1B]">
                  REROUTE RECOMMENDED ({rerouteRecommendation.referral_code})
                </span>
                <span className="text-sm font-semibold px-2.5 py-0.5 rounded bg-white border border-red-200 text-[#DC2626]">
                  {rerouteRecommendation.approval_status?.replace(/_/g, ' ') || 'PENDING APPROVAL'}
                </span>
              </div>
              <p className="text-base text-[#1E293B]">{rerouteRecommendation.reason}</p>
              <div className="flex flex-wrap gap-3 text-base text-[#1E293B] tabular-nums">
                <span>
                  Current: <strong>{rerouteRecommendation.current_hospital_name}</strong> ({rerouteRecommendation.current_hospital_eta} min)
                </span>
                <span>→</span>
                <span className="text-[#0D9488] font-semibold">
                  Recommended: {rerouteRecommendation.recommended_hospital_name} (~{rerouteRecommendation.recommended_hospital_eta} min ETA)
                </span>
              </div>
              {recHospitalObj?.resources && (
                <div className="flex flex-wrap gap-3 text-sm text-[#64748B] tabular-nums">
                  <span>
                    ICU: <strong className="text-[#16A34A]">{recHospitalObj.resources.icu_available}</strong>
                  </span>
                  <span>
                    Ventilators:{' '}
                    <strong className="text-[#16A34A]">{recHospitalObj.resources.ventilators_available}</strong>
                  </span>
                  <span>
                    Oxygen: <strong>{recHospitalObj.resources.oxygen_available ? 'Available' : 'Low'}</strong>
                  </span>
                </div>
              )}
            </div>

            <div className="flex flex-wrap gap-2.5 shrink-0">
              <Button
                variant="success"
                size="lg"
                loading={actionBusy}
                onClick={() => {
                  setRerouteTargetId(rerouteRecommendation.recommended_hospital_id);
                  setConfirmAction('APPROVE_REROUTE');
                }}
                leftIcon={<CheckCircle2 className="h-5 w-5" />}
              >
                Approve &amp; Reroute
              </Button>
              <Button
                variant="secondary"
                size="lg"
                disabled={actionBusy}
                onClick={() => setConfirmAction('REJECT_REROUTE')}
                leftIcon={<XCircle className="h-5 w-5 text-[#DC2626]" />}
              >
                Decline
              </Button>
            </div>
          </div>
        </div>
      )}

      {!isSecureContextOk && (
        <div className="p-3.5 rounded-lg bg-amber-50 border border-amber-200 text-sm text-[#92400E] flex items-center gap-2">
          <AlertTriangle className="h-5 w-5 text-[#D97706] shrink-0" />
          <span>Hardware GPS requires HTTPS on mobile devices. Open RuralCare over `https://`.</span>
        </div>
      )}
      {gpsError && (
        <div className="p-3.5 rounded-lg bg-red-50 border border-red-200 text-sm text-[#991B1B] flex items-center gap-2">
          <AlertTriangle className="h-5 w-5 text-[#DC2626] shrink-0" />
          <span>{gpsError}</span>
        </div>
      )}

      {/* High-Contrast Status Bar + Touch Controls */}
      <div className="bg-[#16324F] text-white rounded-lg p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-2.5">
            <span className="inline-flex items-center gap-2 text-base font-semibold">
              <Truck className="h-5 w-5 text-[#0D9488]" />
              {ambulance?.vehicle_number || selectedAmbId}
            </span>
            <span className="text-sm text-slate-300">
              {ambulance?.driver_name} ({ambulance?.ambulance_type || 'ALS'})
            </span>
            <span
              className={`inline-flex items-center gap-1.5 text-sm font-medium px-2.5 py-0.5 rounded-full ${
                networkOnline && wsConnected ? 'bg-[#16A34A] text-white' : 'bg-[#D97706] text-white'
              }`}
            >
              {networkOnline ? <Wifi className="h-4 w-4" /> : <WifiOff className="h-4 w-4" />}
              {networkOnline ? (wsConnected ? 'Live GPS Sync' : 'Reconnecting') : 'Offline Buffering'}
            </span>
            {queuedPointsCount > 0 && (
              <button
                type="button"
                onClick={() => flushOfflineQueue(selectedAmbId)}
                className="text-sm font-semibold px-2.5 py-0.5 rounded bg-[#D97706] text-white"
              >
                {queuedPointsCount} Buffered (Sync)
              </button>
            )}
            {wakeLockActive && (
              <span className="text-sm px-2.5 py-0.5 rounded bg-white/10 text-slate-200">
                Screen Awake
              </span>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-4 text-sm text-slate-300 tabular-nums">
            <span>
              Accuracy:{' '}
              <strong className="text-white">
                {gpsAccuracy !== null ? `±${Math.round(gpsAccuracy)} m` : 'Waiting'}
              </strong>
            </span>
            <span>
              Last Fix:{' '}
              <strong className="text-white">
                {lastGpsTime ? new Date(lastGpsTime).toLocaleTimeString() : 'Not sent'}
              </strong>
            </span>
            <span>
              Mode:{' '}
              <strong className="text-white">
                {trackingState === 'TRACKING' ? 'LIVE GPS' : connStatus}
              </strong>
            </span>
            <span>
              Completed Trips:{' '}
              <strong className="text-[#5EEAD4]">
                {ambulance?.completed_trips_count ?? 0}
              </strong>
            </span>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:flex sm:flex-wrap gap-2.5">
          {trackingState !== 'TRACKING' ? (
            <Button
              variant="teal"
              size="lg"
              onClick={handleStartJourney}
              leftIcon={<Play className="h-5 w-5" />}
            >
              {trackingState === 'PAUSED' ? 'Resume GPS' : 'Start Journey'}
            </Button>
          ) : (
            <Button
              variant="warning"
              size="lg"
              onClick={handlePauseTracking}
              leftIcon={<Pause className="h-5 w-5" />}
            >
              Pause GPS
            </Button>
          )}

          {trackingState !== 'IDLE' && (
            <Button
              variant="secondary"
              size="lg"
              onClick={() => setConfirmAction('STOP')}
              leftIcon={<Square className="h-5 w-5" />}
            >
              Stop Tracking
            </Button>
          )}

          {activeReferral && activeReferral.status !== 'ARRIVED' && activeReferral.status !== 'COMPLETED' && (
            <Button
              variant="primary"
              size="lg"
              loading={actionBusy}
              onClick={handleMarkArrived}
              leftIcon={<Flag className="h-5 w-5" />}
              className="border border-white/25"
            >
              Report Arrival
            </Button>
          )}

          {activeReferral && activeReferral.status !== 'COMPLETED' && (
            <Button
              variant="success"
              size="lg"
              loading={actionBusy}
              onClick={() => setConfirmAction('COMPLETE')}
              leftIcon={<CheckCircle2 className="h-5 w-5" />}
            >
              Complete Journey
            </Button>
          )}
        </div>
      </div>

      {/* Dominant Full-Width Navigation Map */}
      <div className="space-y-2.5">
        <div className="relative h-[52vh] min-h-[340px] sm:h-[60vh] lg:h-[calc(100vh-320px)]">
          <LiveMap
            phcs={activeReferral?.phc ? [activeReferral.phc] : []}
            hospitals={hospitals}
            ambulances={ambulance ? [ambulance] : []}
            activeRoute={routePolyline}
            oldRoute={oldRoutePolyline}
            completedRoute={completedPolyline}
            center={[18.5204, 73.8567]}
            zoom={13}
            fitRouteOnLoad={true}
            followAmbulanceExternal={followAmbulance}
            onFollowChange={setFollowAmbulance}
            fitTriggerExternal={fitTrigger}
            focusTarget={focusTarget}
            originPhcId={activeReferral?.phc_id}
            destinationHospitalId={activeReferral?.assigned_hospital_id}
            compactTelemetryFooter={true}
            telemetry={{
              distanceRemainingKm,
              roadEtaMinutes: roadEtaMin,
              trafficEtaMinutes: trafficEtaMin,
              speedKmh: displayedSpeed,
              journeyDurationLabel: formatDuration(elapsedSec),
              referralStatus: activeReferral?.status,
              lastGpsUpdate: lastGpsTime,
              accuracyMeters: gpsAccuracy,
              connectionStatus: connStatus,
            }}
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant={followAmbulance ? 'primary' : 'secondary'}
            size="sm"
            onClick={() => setFollowAmbulance((v) => !v)}
            leftIcon={<Compass className="h-4 w-4" />}
          >
            {followAmbulance ? 'Following Ambulance' : 'Follow Ambulance'}
          </Button>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => {
              setFollowAmbulance(false);
              setFitTrigger((n) => n + 1);
            }}
            leftIcon={<Maximize2 className="h-4 w-4" />}
          >
            Recenter Route
          </Button>
          {destHosp && (
            <>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  setFollowAmbulance(false);
                  setFocusTarget({
                    lat: destHosp.latitude,
                    lon: destHosp.longitude,
                    zoom: 15,
                    ts: Date.now(),
                  });
                }}
                leftIcon={<MapPin className="h-4 w-4 text-[#16324F]" />}
              >
                View Destination
              </Button>
              <a
                href={(() => {
                  const params = new URLSearchParams({
                    api: '1',
                    destination: `${destHosp.latitude},${destHosp.longitude}`,
                    travelmode: 'driving',
                  });
                  if (ambulance?.current_latitude && ambulance?.current_longitude) {
                    params.set('origin', `${ambulance.current_latitude},${ambulance.current_longitude}`);
                  }
                  const isPrePickup =
                    activeReferral &&
                    ['PENDING', 'ACCEPTED', 'HOSPITAL_ACCEPTED', 'AMBULANCE_ASSIGNED'].includes(
                      activeReferral.status
                    );
                  if (isPrePickup && activeReferral?.phc?.latitude && activeReferral?.phc?.longitude) {
                    params.set(
                      'waypoints',
                      `${activeReferral.phc.latitude},${activeReferral.phc.longitude}`
                    );
                  }
                  return `https://www.google.com/maps/dir/?${params.toString()}`;
                })()}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold bg-[#16324F] text-white hover:bg-[#1e4368] transition-colors"
              >
                <Navigation className="h-3.5 w-3.5" />
                Navigate in Google Maps
              </a>
            </>
          )}
          <Button
            variant={voiceAlertsEnabled ? 'teal' : 'secondary'}
            size="sm"
            onClick={() => setVoiceAlertsEnabled((v) => !v)}
            leftIcon={voiceAlertsEnabled ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />}
          >
            {voiceAlertsEnabled ? 'Voice Alerts On' : 'Voice Muted'}
          </Button>
          <span className="text-sm text-[#64748B] ml-auto">
            Routing: {osrmSource === 'osrm' ? 'OSRM Road Network' : 'Fallback Distance'}
          </span>
        </div>
      </div>

      {/* Bottom Essential Journey Information Panel */}
      <Card padding="md" className="space-y-4">
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 tabular-nums">
          <div className="bg-[#F5F7FA] border border-[#E2E8F0] rounded-md p-3.5">
            <div className="text-sm text-[#64748B]">Remaining Distance</div>
            <div className="text-2xl font-semibold text-[#16324F] mt-1">{distanceRemainingKm} km</div>
          </div>
          <div className="bg-[#F5F7FA] border border-[#E2E8F0] rounded-md p-3.5">
            <div className="text-sm text-[#64748B]">Estimated Arrival</div>
            <div className="text-2xl font-semibold text-[#0D9488] mt-1">
              {roadEtaMin} min
              {trafficEtaMin > roadEtaMin && (
                <span className="text-sm text-[#D97706] ml-1">({trafficEtaMin}m)</span>
              )}
            </div>
          </div>
          <div className="bg-[#F5F7FA] border border-[#E2E8F0] rounded-md p-3.5">
            <div className="text-sm text-[#64748B]">Current Speed</div>
            <div className="text-2xl font-semibold text-[#1E293B] mt-1">
              {Math.round(displayedSpeed)} km/h
            </div>
          </div>
          <div className="bg-[#F5F7FA] border border-[#E2E8F0] rounded-md p-3.5">
            <div className="text-sm text-[#64748B]">Journey Duration</div>
            <div className="text-xl font-semibold text-[#1E293B] mt-1 flex items-center gap-1.5">
              <Clock className="h-4 w-4 text-[#64748B]" />
              {formatDuration(elapsedSec)}
            </div>
          </div>
          <div className="bg-[#F5F7FA] border border-[#E2E8F0] rounded-md p-3.5">
            <div className="text-sm text-[#64748B]">GPS Accuracy</div>
            <div className="text-xl font-semibold text-[#1E293B] mt-1">
              {gpsAccuracy !== null ? `±${Math.round(gpsAccuracy)} m` : '—'}
            </div>
          </div>
          <div className="bg-[#F5F7FA] border border-[#E2E8F0] rounded-md p-3.5">
            <div className="text-sm text-[#64748B]">Last Fix</div>
            <div className="text-base font-semibold text-[#1E293B] mt-1.5">
              {lastGpsTime ? new Date(lastGpsTime).toLocaleTimeString() : 'Pending'}
            </div>
          </div>
        </div>

        {activeReferral &&
          destHosp &&
          ambulance &&
          haversineDistanceMeters(
            ambulance.current_latitude,
            ambulance.current_longitude,
            destHosp.latitude,
            destHosp.longitude
          ) <= 150 &&
          activeReferral.status !== 'COMPLETED' && (
            <div className="rounded-lg border border-emerald-300 bg-emerald-50 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
              <div className="text-sm text-emerald-900">
                <strong>At Hospital Gate (&le;150m from {destHosp.name})</strong> — Ready to hand over patient to ER.
              </div>
              <Button
                variant="teal"
                size="sm"
                onClick={() => setConfirmAction('COMPLETE')}
                leftIcon={<CheckCircle2 className="h-4 w-4" />}
              >
                Mark Arrived at Hospital
              </Button>
            </div>
          )}

        {activeReferral ? (
          <div className="pt-4 border-t border-[#E2E8F0] space-y-3">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-base">
              <div>
                <span className="text-sm text-[#64748B] block">Origin PHC</span>
                <strong className="text-[#1E293B]">{activeReferral.phc?.name || 'Origin PHC'}</strong>
                {activeReferral.phc?.contact_number && (
                  <a
                    href={`tel:${activeReferral.phc.contact_number}`}
                    className="text-sm text-[#0D9488] font-medium flex items-center gap-1.5 mt-1"
                  >
                    <Phone className="h-4 w-4" /> {activeReferral.phc.contact_number}
                  </a>
                )}
              </div>

              <div>
                <span className="text-sm text-[#64748B] block">Destination Hospital</span>
                <strong className="text-[#16324F]">
                  {destHosp?.name || 'Pending Assignment'}
                </strong>
                {destHosp?.contact_number && (
                  <a
                    href={`tel:${destHosp.contact_number}`}
                    className="text-sm text-[#0D9488] font-medium flex items-center gap-1.5 mt-1"
                  >
                    <Phone className="h-4 w-4" /> Call ER ({destHosp.contact_number})
                  </a>
                )}
              </div>

              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <strong className="text-[#1E293B]">{activeReferral.referral_code}</strong>
                  <StatusBadge status={activeReferral.status} />
                  <GoldenHourBadge createdAt={activeReferral.created_at} status={activeReferral.status} />
                </div>
                <p className="text-sm text-[#1E293B]">
                  {activeReferral.patient?.name} ({activeReferral.patient?.age}{' '}
                  {activeReferral.patient?.gender}) —{' '}
                  <span className="text-[#DC2626] font-medium">SpO2 {activeReferral.spo2 ?? '—'}%</span>
                </p>
              </div>
            </div>
            <SbarHandoverCard referral={activeReferral} />
          </div>
        ) : (
          <div className="pt-3 border-t border-[#E2E8F0] space-y-1.5 text-base text-[#64748B]">
            <p>
              No active emergency transfer currently assigned to{' '}
              {ambulance?.vehicle_number || selectedAmbId}.
            </p>
            {(() => {
              const dispatchedOthers = allAmbulances.filter(
                (a) => !a.is_available && a.id !== selectedAmbId
              );
              if (dispatchedOthers.length === 0) return null;
              return (
                <p className="text-sm text-[#0D9488] font-medium">
                  Active dispatch currently assigned to:{' '}
                  {dispatchedOthers.map((a) => `${a.vehicle_number} (${a.driver_name})`).join(', ')}.
                  Sign in as that unit&apos;s operator to run route navigation, or open Command Center to monitor live.
                </p>
              );
            })()}
          </div>
        )}
      </Card>

      {/* Non-Essential / Stationary Controls */}
      <Card padding="sm">
        <button
          type="button"
          onClick={() => setShowStationaryDrawer((v) => !v)}
          className="w-full flex items-center justify-between text-[15px] font-medium text-[#64748B] hover:text-[#1E293B]"
        >
          <span className="flex items-center gap-2">
            <FlaskConical className="h-4 w-4 text-[#D97706]" />
            Stationary / Attendant Settings &amp; Test Simulation Fallback
          </span>
          {showStationaryDrawer ? (
            <ChevronUp className="h-4 w-4" />
          ) : (
            <ChevronDown className="h-4 w-4" />
          )}
        </button>

        {showStationaryDrawer && (
          <div className="mt-4 pt-4 border-t border-[#E2E8F0] grid grid-cols-1 md:grid-cols-2 gap-4 text-sm">
            <div className="space-y-2">
              <p className="text-sm text-[#D97706] font-medium">
                Safety Notice: Operate these controls only when stationary or by an attendant.
              </p>
              {(user?.role === 'ADMIN' ||
                user?.role === 'COMMAND_CENTER' ||
                !user?.associated_entity_id) && (
                <div>
                  <label className="block text-[15px] text-[#1E293B] font-medium mb-1.5">
                    Switch Ambulance Unit
                  </label>
                  <select
                    value={selectedAmbId}
                    onChange={(e) => {
                      stopGpsWatcherOnly();
                      setTrackingState('IDLE');
                      setIsSimulating(false);
                      setSelectedAmbId(e.target.value);
                    }}
                    className="w-full h-11 px-3.5 bg-white border border-[#E2E8F0] rounded-md text-base text-[#1E293B]"
                  >
                    {allAmbulances.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.vehicle_number} — {a.driver_name}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>

            <div className="space-y-2">
              <label className="block text-[15px] text-[#1E293B] font-medium">
                Desktop Test Route Playback (is_simulated=true)
              </label>
              <div className="flex flex-wrap items-center gap-2">
                {[1, 5, 10].map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => setSimulationSpeed(s)}
                    className={`px-3 py-1.5 rounded border text-sm font-medium ${
                      simulationSpeed === s
                        ? 'bg-[#16324F] text-white border-[#16324F]'
                        : 'bg-white border-[#E2E8F0] text-[#64748B]'
                    }`}
                  >
                    {s}x
                  </button>
                ))}
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={routePolyline.length < 2}
                  onClick={() => {
                    stopGpsWatcherOnly();
                    setTrackingState('IDLE');
                    if (routePolyline.length >= 2) {
                      const cum = calculateCumulativeDistances(routePolyline);
                      const total = cum[cum.length - 1] || 0;
                      if (simDistanceRef.current >= total || simDistanceRef.current === 0) {
                        simDistanceRef.current = 0;
                        setCompletedPolyline([]);
                      }
                      setSimCumDistances(cum);
                      setIsSimulating((v) => !v);
                    }
                  }}
                >
                  {isSimulating ? 'Pause Playback' : 'Run Test Playback'}
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setIsSimulating(false);
                    simDistanceRef.current = 0;
                    setCompletedPolyline([]);
                    if (routePolyline.length > 0) {
                      const [startLat, startLon] = routePolyline[0];
                      setAmbulance((prevAmb) =>
                        prevAmb
                          ? {
                              ...prevAmb,
                              current_latitude: startLat,
                              current_longitude: startLon,
                            }
                          : null
                      );
                    }
                  }}
                >
                  Reset
                </Button>
              </div>
            </div>
          </div>
        )}
      </Card>

      <CompletedRecordsPanel
        entityType="ambulance"
        entityId={selectedAmbId || user?.associated_entity_id || undefined}
        title="Ambulance Completed Trips (Day / Month / Year)"
      />

      <ConfirmDialog
        open={confirmAction !== null}
        title={
          confirmAction === 'STOP'
            ? 'Stop Live GPS Tracking?'
            : confirmAction === 'COMPLETE'
            ? 'Complete Patient Handover & Journey?'
            : confirmAction === 'APPROVE_REROUTE'
            ? `Approve Reroute to ${rerouteRecommendation?.recommended_hospital_name}?`
            : 'Decline Recommended Reroute?'
        }
        message={
          confirmAction === 'STOP'
            ? 'Stopping tracking puts this unit OFFLINE for Command Center and receiving hospital observers.'
            : confirmAction === 'COMPLETE'
            ? 'Confirms the patient has been handed over to the receiving emergency department and frees the ambulance.'
            : confirmAction === 'APPROVE_REROUTE'
            ? 'Switches your active destination and navigation polyline immediately.'
            : 'Declining will re-evaluate alternative candidate hospitals.'
        }
        confirmLabel={
          confirmAction === 'STOP'
            ? 'Stop Tracking'
            : confirmAction === 'COMPLETE'
            ? 'Complete Handover'
            : confirmAction === 'APPROVE_REROUTE'
            ? 'Approve & Reroute'
            : 'Decline Reroute'
        }
        tone={
          confirmAction === 'STOP' || confirmAction === 'REJECT_REROUTE'
            ? 'danger'
            : confirmAction === 'APPROVE_REROUTE' || confirmAction === 'COMPLETE'
            ? 'teal'
            : 'primary'
        }
        loading={actionBusy}
        onConfirm={executeConfirmedAction}
        onCancel={() => {
          setConfirmAction(null);
          setRerouteTargetId(undefined);
        }}
      />
    </div>
  );
};
