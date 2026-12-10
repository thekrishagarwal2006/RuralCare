import React, { useEffect, useState, useCallback, useRef, useMemo } from 'react';
import { Link } from 'react-router-dom';
import {
  Truck,
  Activity,
  Navigation,
  AlertTriangle,
  Building2,
  RefreshCw,
  CheckCircle2,
  ShieldAlert,
  XCircle,
  MapPin,
  Clock,
  Phone,
  Maximize2,
  ExternalLink,
  Download,
  BarChart3,
} from 'lucide-react';
import { SurgeForecastBanner } from '../../components/ClinicalInsights';
import { commandCenterApi, ambulanceApi, reroutingApi, hospitalApi } from '../../services/api';
import { StatusBadge } from '../../components/StatusBadge';
import { LiveMap } from '../../components/LiveMap';
import { useWebSocketContext } from '../../contexts/WebSocketContext';
import { Ambulance, Hospital, PHCCenter, Referral, RerouteEvaluationResult } from '../../types';
import {
  matchesAmbulanceSearch,
  matchesHospitalSearch,
  matchesReferralSearch,
} from '../../utils/search';
import {
  Button,
  Card,
  CardHeader,
  ConfirmDialog,
  DashboardSkeleton,
  ErrorState,
  SearchBar,
  StatCard,
} from '../../components/ui';

type QuickFilter = 'ALL' | 'ACTIVE_REF' | 'CRITICAL' | 'ICU_AVAIL' | 'OFFLINE_AMB';
type LeftTab = 'referrals' | 'ambulances' | 'hospitals';

export const CommandCenterDashboard: React.FC = () => {
  const { lastEvent, reconnectVersion } = useWebSocketContext();
  const [data, setData] = useState<any>(null);
  const [hierarchy, setHierarchy] = useState<Record<string, Record<string, string[]>>>({});
  const [selectedState, setSelectedState] = useState<string>('Maharashtra');
  const [selectedDistrict, setSelectedDistrict] = useState<string>('Pune');
  const [selectedCity, setSelectedCity] = useState<string>('');

  const [leftTab, setLeftTab] = useState<LeftTab>('referrals');
  const [quickFilter, setQuickFilter] = useState<QuickFilter>('ALL');
  const [searchTerm, setSearchTerm] = useState('');

  const [selectedReferral, setSelectedReferral] = useState<Referral | null>(null);
  const [selectedHospital, setSelectedHospital] = useState<Hospital | null>(null);
  const [selectedAmbulance, setSelectedAmbulance] = useState<Ambulance | null>(null);
  const [focusTarget, setFocusTarget] = useState<{
    lat: number;
    lon: number;
    zoom?: number;
    ts: number;
  } | null>(null);

  const [activeRoute, setActiveRoute] = useState<[number, number][]>([]);
  const [completedRoute, setCompletedRoute] = useState<[number, number][]>([]);
  const [routeMeta, setRouteMeta] = useState<{
    distanceKm?: number;
    roadEta?: number;
    trafficEta?: number;
  }>({});
  const [pendingReroute, setPendingReroute] = useState<RerouteEvaluationResult | null>(null);
  const [confirmReroute, setConfirmReroute] = useState<'APPROVE' | 'REJECT' | null>(null);
  const [loading, setLoading] = useState(true);
  const [analytics, setAnalytics] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const trackedAmbIdRef = useRef<string | null>(null);

  const fetchOverview = useCallback(async () => {
    try {
      setError(null);
      const filters: { state?: string; district?: string; city?: string } = {};
      if (selectedState) filters.state = selectedState;
      if (selectedDistrict) filters.district = selectedDistrict;
      if (selectedCity) filters.city = selectedCity;

      const [res, hierRes, analyticsRes] = await Promise.all([
        commandCenterApi.getOverview(filters),
        hospitalApi.getLocationHierarchy().catch(() => null),
        commandCenterApi.getAnalytics().catch(() => null),
      ]);
      setData(res);
      if (hierRes?.hierarchy) setHierarchy(hierRes.hierarchy);
      if (analyticsRes) setAnalytics(analyticsRes);

      const activeRefs: Referral[] = res.active_referrals || [];
      setSelectedReferral((prev) => {
        if (prev) {
          const updated = activeRefs.find((r) => r.id === prev.id);
          if (updated) return updated;
        }
        return activeRefs[0] || null;
      });

      const activeWithAmb = activeRefs.find((r) => r.assigned_ambulance_id);
      const targetAmbId = activeWithAmb?.assigned_ambulance_id || null;
      trackedAmbIdRef.current = targetAmbId;

      if (targetAmbId) {
        const [routeRes, hist] = await Promise.all([
          ambulanceApi.getRoute(targetAmbId).catch(() => null),
          ambulanceApi.getLocationHistory(targetAmbId, 200).catch(() => []),
        ]);
        if (routeRes?.polyline) {
          setActiveRoute(routeRes.polyline);
          setRouteMeta({
            distanceKm: routeRes.distance_km,
            roadEta: routeRes.eta_minutes,
            trafficEta: routeRes.traffic_eta_minutes,
          });
        }
        if (hist?.length > 0) {
          setCompletedRoute(hist.map((p: any): [number, number] => [p.latitude, p.longitude]));
        }
      } else {
        setActiveRoute([]);
        setCompletedRoute([]);
        setRouteMeta({});
      }
    } catch (err: any) {
      setError(err?.response?.data?.detail || 'Failed to load command center telemetry.');
    } finally {
      setLoading(false);
    }
  }, [selectedState, selectedDistrict, selectedCity]);

  useEffect(() => {
    fetchOverview();
  }, [fetchOverview, reconnectVersion]);

  useEffect(() => {
    if (!lastEvent) return;
    const { event_type, data: evData } = lastEvent;

    if (event_type === 'AMBULANCE_LOCATION_UPDATED' && evData?.ambulance_id) {
      setData((prev: any) => {
        if (!prev?.ambulances) return prev;
        return {
          ...prev,
          ambulances: prev.ambulances.map((a: Ambulance) =>
            a.id === evData.ambulance_id
              ? {
                  ...a,
                  current_latitude: evData.latitude,
                  current_longitude: evData.longitude,
                  speed: evData.speed,
                  last_speed: evData.speed,
                  heading: evData.heading,
                  last_heading: evData.heading,
                  last_accuracy: evData.accuracy,
                  last_location_at: evData.timestamp,
                  connection_status: evData.connection_status || 'ONLINE',
                }
              : a
          ),
        };
      });
      if (evData.ambulance_id === trackedAmbIdRef.current) {
        setCompletedRoute((prev) => [...prev.slice(-200), [evData.latitude, evData.longitude]]);
      }
      return;
    }

    if (event_type === 'REROUTE_RECOMMENDED' && evData) {
      setPendingReroute(evData);
      if (evData.polyline?.length > 1) {
        setActiveRoute(evData.polyline);
      }
    } else if (event_type === 'REROUTE_ACCEPTED' || event_type === 'REROUTE_REJECTED') {
      setPendingReroute(null);
    }

    fetchOverview();
  }, [lastEvent, fetchOverview]);

  const executeRerouteAction = async () => {
    if (!pendingReroute?.referral_id || !confirmReroute) return;
    setBusy(true);
    try {
      if (confirmReroute === 'APPROVE' && pendingReroute.recommended_hospital_id) {
        await reroutingApi.approve(
          pendingReroute.referral_id,
          pendingReroute.recommended_hospital_id,
          false
        );
      } else if (confirmReroute === 'REJECT') {
        await reroutingApi.reject(
          pendingReroute.referral_id,
          pendingReroute.recommended_hospital_id,
          'Rejected by Command Center dispatcher'
        );
      }
      setPendingReroute(null);
      setConfirmReroute(null);
      await fetchOverview();
    } catch (e: any) {
      alert(e?.response?.data?.detail || 'Failed to update rerouting decision');
    } finally {
      setBusy(false);
    }
  };

  const hospitals: Hospital[] = data?.hospitals || [];
  const phcs: PHCCenter[] = data?.phcs || [];
  const ambulances: Ambulance[] = data?.ambulances || [];
  const activeReferrals: Referral[] = data?.active_referrals || [];

  const stats = useMemo(() => {
    const onlineAmbs = ambulances.filter((a) => a.connection_status === 'ONLINE').length;
    const inTransit = activeReferrals.filter((r) =>
      ['IN_TRANSIT', 'AT_RISK', 'REROUTING', 'CONNECTION_LOST'].includes(r.status)
    ).length;
    const criticalRefs = activeReferrals.filter(
      (r) =>
        r.priority === 'CRITICAL' ||
        ['AT_RISK', 'REROUTING', 'CONNECTION_LOST'].includes(r.status)
    ).length;
    const icuAvailableHosps = hospitals.filter((h) => (h.resources?.icu_available || 0) > 0).length;
    const shortageHosps = hospitals.filter(
      (h) => (h.resources?.icu_available || 0) === 0 || h.resources?.oxygen_available === false
    ).length;
    const rerouteNeeded = activeReferrals.filter((r) =>
      ['AT_RISK', 'REROUTING'].includes(r.status)
    ).length;

    return {
      onlineAmbs,
      inTransit,
      criticalRefs,
      icuAvailableHosps,
      shortageHosps,
      rerouteNeeded,
      completedTransfers: data?.metrics?.completed_transfers ?? 0,
    };
  }, [ambulances, activeReferrals, hospitals, data?.metrics?.completed_transfers]);

  const mapAmbulances = useMemo(() => {
    if (quickFilter === 'OFFLINE_AMB') {
      return ambulances.filter((a) => (a.connection_status || 'OFFLINE') === 'OFFLINE');
    }
    return ambulances;
  }, [ambulances, quickFilter]);

  const mapHospitals = useMemo(() => {
    if (quickFilter === 'ICU_AVAIL') {
      return hospitals.filter((h) => (h.resources?.icu_available || 0) > 0);
    }
    return hospitals;
  }, [hospitals, quickFilter]);

  const filteredList = useMemo(() => {
    if (leftTab === 'referrals') {
      return activeReferrals.filter((r) => {
        if (quickFilter === 'CRITICAL' && r.priority !== 'CRITICAL' && r.status !== 'AT_RISK') {
          return false;
        }
        return matchesReferralSearch(r, searchTerm);
      });
    }
    if (leftTab === 'ambulances') {
      return mapAmbulances.filter((a) => matchesAmbulanceSearch(a, searchTerm));
    }
    return mapHospitals.filter((h) => matchesHospitalSearch(h, searchTerm));
  }, [leftTab, activeReferrals, mapAmbulances, mapHospitals, quickFilter, searchTerm]);

  const totalTabCount =
    leftTab === 'referrals'
      ? activeReferrals.length
      : leftTab === 'ambulances'
      ? mapAmbulances.length
      : mapHospitals.length;

  const focusOnMap = (lat: number, lon: number) => {
    setFocusTarget({ lat, lon, zoom: 14, ts: Date.now() });
  };

  if (loading) {
    return (
      <div className="max-w-[1600px] mx-auto px-4 sm:px-6 py-6">
        <DashboardSkeleton />
      </div>
    );
  }

  const trackedAmb = ambulances.find((a) => a.id === trackedAmbIdRef.current);

  return (
    <div className="max-w-[1600px] mx-auto px-4 sm:px-6 py-5 space-y-5">
      {error && <ErrorState message={error} onRetry={fetchOverview} />}

      {pendingReroute && pendingReroute.recommended_hospital_id && (
        <div
          role="alert"
          className="bg-red-50 border-2 border-[#DC2626] rounded-lg p-4 flex flex-col md:flex-row md:items-center justify-between gap-4"
        >
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-base font-semibold text-[#991B1B]">
              <ShieldAlert className="h-5 w-5 text-[#DC2626]" />
              Command Reroute Authorization Required ({pendingReroute.referral_code})
            </div>
            <p className="text-base text-[#1E293B]">{pendingReroute.reason}</p>
            <p className="text-sm text-[#0D9488] font-medium">
              Proposed Destination: {pendingReroute.recommended_hospital_name} (~
              {pendingReroute.recommended_hospital_eta} min ETA)
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <Button
              variant="success"
              size="md"
              loading={busy}
              onClick={() => setConfirmReroute('APPROVE')}
              leftIcon={<CheckCircle2 className="h-4 w-4" />}
            >
              Approve ({pendingReroute.recommended_hospital_name})
            </Button>
            <Button
              variant="secondary"
              size="md"
              disabled={busy}
              onClick={() => setConfirmReroute('REJECT')}
              leftIcon={<XCircle className="h-4 w-4 text-[#DC2626]" />}
            >
              Decline
            </Button>
          </div>
        </div>
      )}

      {/* Region Scope & Quick Action Controls */}
      {Array.isArray(data?.surge_alerts) && data.surge_alerts.length > 0 && (
        <SurgeForecastBanner
          forecast={data.surge_alerts[0]}
          title={`District ICU Surge Alert (${data.surge_alerts.length} hospital${data.surge_alerts.length > 1 ? 's' : ''})`}
        />
      )}

      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 bg-white border border-[#E2E8F0] rounded-lg px-4 py-3">
        <div className="flex flex-wrap items-center gap-2.5 text-sm">
          <MapPin className="h-4 w-4 text-[#0D9488]" />
          <span className="font-medium text-[#64748B]">Jurisdiction:</span>
          <select
            value={selectedState}
            onChange={(e) => {
              setSelectedState(e.target.value);
              setSelectedDistrict('');
              setSelectedCity('');
            }}
            className="h-10 px-3 bg-[#F5F7FA] border border-[#E2E8F0] rounded text-[15px] font-medium text-[#1E293B]"
          >
            <option value="">All India</option>
            {Object.keys(hierarchy).map((st) => (
              <option key={st} value={st}>
                {st}
              </option>
            ))}
          </select>
          <select
            value={selectedDistrict}
            onChange={(e) => {
              setSelectedDistrict(e.target.value);
              setSelectedCity('');
            }}
            className="h-10 px-3 bg-[#F5F7FA] border border-[#E2E8F0] rounded text-[15px] font-medium text-[#1E293B]"
          >
            <option value="">All Districts</option>
            {(selectedState && hierarchy[selectedState]
              ? Object.keys(hierarchy[selectedState])
              : []
            ).map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </select>
          <select
            value={selectedCity}
            onChange={(e) => setSelectedCity(e.target.value)}
            className="h-10 px-3 bg-[#F5F7FA] border border-[#E2E8F0] rounded text-[15px] font-medium text-[#1E293B]"
          >
            <option value="">All Cities</option>
            {(selectedState && selectedDistrict && hierarchy[selectedState]?.[selectedDistrict]
              ? hierarchy[selectedState][selectedDistrict]
              : []
            ).map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Link to="/live-map">
            <Button variant="secondary" size="sm" leftIcon={<Maximize2 className="h-4 w-4" />}>
              Full GIS Screen
            </Button>
          </Link>
          <Link to="/audit-logs">
            <Button variant="secondary" size="sm" leftIcon={<Clock className="h-4 w-4" />}>
              Audit Log
            </Button>
          </Link>
        </div>
      </div>

      {/* 8 Operational Statistics */}
      <div className="grid grid-cols-2 sm:grid-cols-4 xl:grid-cols-8 gap-3">
        <StatCard
          label="Fleet / Online"
          value={`${stats.onlineAmbs}/${ambulances.length}`}
          icon={<Truck className="h-4 w-4 text-[#0D9488]" />}
          tone="teal"
        />
        <StatCard
          label="Active Referrals"
          value={activeReferrals.length}
          icon={<Activity className="h-4 w-4 text-[#16324F]" />}
        />
        <StatCard
          label="In Transit"
          value={stats.inTransit}
          icon={<Navigation className="h-4 w-4 text-[#2563EB]" />}
          tone="info"
        />
        <StatCard
          label="Critical Cases"
          value={stats.criticalRefs}
          icon={<AlertTriangle className="h-4 w-4 text-[#DC2626]" />}
          tone={stats.criticalRefs > 0 ? 'danger' : 'default'}
        />
        <StatCard
          label="Hospitals w/ ICU"
          value={`${stats.icuAvailableHosps}/${hospitals.length}`}
          icon={<Building2 className="h-4 w-4 text-[#16A34A]" />}
          tone="success"
        />
        <StatCard
          label="Shortage Sites"
          value={stats.shortageHosps}
          icon={<AlertTriangle className="h-4 w-4 text-[#D97706]" />}
          tone={stats.shortageHosps > 0 ? 'warning' : 'default'}
        />
        <StatCard
          label="Need Rerouting"
          value={stats.rerouteNeeded}
          icon={<RefreshCw className="h-4 w-4 text-[#DC2626]" />}
          tone={stats.rerouteNeeded > 0 ? 'danger' : 'default'}
        />
        <StatCard
          label="Completed"
          value={stats.completedTransfers}
          icon={<CheckCircle2 className="h-4 w-4 text-[#16A34A]" />}
          tone="success"
        />
      </div>

      {/* Flagship 3-Panel Operations Room */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* LEFT PANEL */}
        <Card padding="sm" className="lg:col-span-3 flex flex-col h-[620px]">
          <div className="flex gap-1 border-b border-[#E2E8F0] pb-2.5 mb-3">
            {[
              { id: 'referrals' as const, label: `Referrals (${activeReferrals.length})` },
              { id: 'ambulances' as const, label: `Fleet (${ambulances.length})` },
              { id: 'hospitals' as const, label: `Hospitals (${hospitals.length})` },
            ].map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setLeftTab(t.id)}
                className={`flex-1 py-2 px-2 rounded text-sm font-medium transition-colors ${
                  leftTab === t.id
                    ? 'bg-[#16324F] text-white'
                    : 'text-[#64748B] hover:bg-[#F5F7FA] hover:text-[#1E293B]'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          <div className="space-y-2.5 mb-3">
            <SearchBar
              value={searchTerm}
              onChange={setSearchTerm}
              placeholder={`Search ${leftTab}...`}
              compact={true}
              resultCount={filteredList.length}
              totalCount={totalTabCount}
            />
            <div className="flex flex-wrap gap-1.5 text-sm">
              {[
                { key: 'ALL' as const, label: 'All' },
                { key: 'CRITICAL' as const, label: 'Critical' },
                { key: 'ICU_AVAIL' as const, label: 'ICU Avail' },
                { key: 'OFFLINE_AMB' as const, label: 'Offline Fleet' },
              ].map((f) => (
                <button
                  key={f.key}
                  type="button"
                  onClick={() => setQuickFilter(f.key)}
                  className={`px-2.5 py-1 rounded border font-medium ${
                    quickFilter === f.key
                      ? 'bg-[#0D9488] text-white border-[#0D9488]'
                      : 'bg-white text-[#64748B] border-[#E2E8F0]'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex-1 overflow-y-auto divide-y divide-[#E2E8F0] pr-1">
            {filteredList.length === 0 ? (
              <div className="py-8 px-2 text-center space-y-2">
                <p className="text-base text-[#64748B]">No matching {leftTab}.</p>
                {searchTerm && (
                  <Button variant="secondary" size="sm" onClick={() => setSearchTerm('')}>
                    Clear Search
                  </Button>
                )}
              </div>
            ) : leftTab === 'referrals' ? (
              (filteredList as Referral[]).map((ref) => (
                <button
                  key={ref.id}
                  type="button"
                  onClick={() => {
                    setSelectedReferral(ref);
                    setSelectedHospital(null);
                    setSelectedAmbulance(null);
                    const amb = ambulances.find((a) => a.id === ref.assigned_ambulance_id);
                    if (amb) focusOnMap(amb.current_latitude, amb.current_longitude);
                    else if (ref.hospital) focusOnMap(ref.hospital.latitude, ref.hospital.longitude);
                  }}
                  className={`w-full text-left py-3 px-2.5 rounded transition-colors space-y-1 ${
                    selectedReferral?.id === ref.id ? 'bg-[#EEF3F8]' : 'hover:bg-[#F5F7FA]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1.5">
                    <span className="text-[15px] font-semibold text-[#16324F]">
                      {ref.referral_code}
                    </span>
                    <StatusBadge status={ref.status} />
                  </div>
                  <p className="text-sm text-[#1E293B] truncate">
                    {ref.patient?.name || 'Patient'} • {ref.emergency_type}
                  </p>
                  <p className="text-sm text-[#64748B] truncate">
                    {ref.hospital?.name || 'Pending Hospital'}
                  </p>
                </button>
              ))
            ) : leftTab === 'ambulances' ? (
              (filteredList as Ambulance[]).map((amb) => (
                <button
                  key={amb.id}
                  type="button"
                  onClick={() => {
                    setSelectedAmbulance(amb);
                    setSelectedHospital(null);
                    focusOnMap(amb.current_latitude, amb.current_longitude);
                  }}
                  className={`w-full text-left py-3 px-2.5 rounded transition-colors space-y-1 ${
                    selectedAmbulance?.id === amb.id ? 'bg-[#EEF3F8]' : 'hover:bg-[#F5F7FA]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1.5">
                    <span className="text-[15px] font-semibold text-[#16324F]">
                      {amb.vehicle_number}
                    </span>
                    <span
                      className={`text-sm font-semibold px-2 py-0.5 rounded border ${
                        amb.connection_status === 'ONLINE'
                          ? 'bg-green-50 text-[#16A34A] border-green-200'
                          : 'bg-slate-100 text-[#64748B] border-[#E2E8F0]'
                      }`}
                    >
                      {amb.connection_status || 'OFFLINE'}
                    </span>
                  </div>
                  <p className="text-sm text-[#64748B]">
                    {amb.driver_name} ({amb.ambulance_type || 'ALS'}) •{' '}
                    {Math.round(amb.last_speed ?? 0)} km/h
                  </p>
                </button>
              ))
            ) : (
              (filteredList as Hospital[]).map((h) => (
                <button
                  key={h.id}
                  type="button"
                  onClick={() => {
                    setSelectedHospital(h);
                    setSelectedAmbulance(null);
                    focusOnMap(h.latitude, h.longitude);
                  }}
                  className={`w-full text-left py-3 px-2.5 rounded transition-colors space-y-1 ${
                    selectedHospital?.id === h.id ? 'bg-[#EEF3F8]' : 'hover:bg-[#F5F7FA]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1.5">
                    <span className="text-[15px] font-semibold text-[#1E293B] truncate">
                      {h.name}
                    </span>
                    <span
                      className={`text-sm font-semibold tabular-nums shrink-0 ${
                        (h.resources?.icu_available || 0) > 0
                          ? 'text-[#16A34A]'
                          : 'text-[#DC2626]'
                      }`}
                    >
                      ICU {h.resources?.icu_available ?? 0}/{h.resources?.icu_total ?? 0}
                    </span>
                  </div>
                  <p className="text-sm text-[#64748B]">
                    {h.city || h.district} • Vent {h.resources?.ventilators_available ?? 0} •{' '}
                    {h.resources?.oxygen_available ? 'O2 OK' : 'No O2'}
                  </p>
                </button>
              ))
            )}
          </div>
        </Card>

        {/* CENTRAL PANEL: Large Real-Time Map */}
        <div className="lg:col-span-6 h-[620px]">
          <LiveMap
            phcs={phcs}
            hospitals={mapHospitals}
            ambulances={mapAmbulances}
            activeRoute={activeRoute}
            completedRoute={completedRoute}
            center={[18.5204, 73.8567]}
            zoom={12}
            focusTarget={focusTarget}
            enableLayerFilters={true}
            originPhcId={selectedReferral?.phc_id}
            destinationHospitalId={selectedReferral?.assigned_hospital_id}
            onSelectHospital={(h) => {
              setSelectedHospital(h);
              setSelectedAmbulance(null);
            }}
            onSelectAmbulance={(a) => {
              setSelectedAmbulance(a);
              setSelectedHospital(null);
            }}
            telemetry={{
              distanceRemainingKm: routeMeta.distanceKm,
              roadEtaMinutes: routeMeta.roadEta,
              trafficEtaMinutes: routeMeta.trafficEta,
              speedKmh: trackedAmb?.speed ?? trackedAmb?.last_speed,
              referralStatus: selectedReferral?.status,
              lastGpsUpdate: trackedAmb?.last_location_at,
              accuracyMeters: trackedAmb?.last_accuracy,
              connectionStatus: trackedAmb?.connection_status,
            }}
          />
        </div>

        {/* RIGHT PANEL */}
        <div className="lg:col-span-3 flex flex-col gap-4 h-[620px]">
          <Card padding="sm" className="shrink-0 space-y-3">
            {selectedHospital ? (
              <>
                <CardHeader
                  title={selectedHospital.name}
                  subtitle={`${selectedHospital.tier} • ${selectedHospital.city || selectedHospital.district}`}
                  icon={<Building2 className="h-5 w-5 text-[#0D9488]" />}
                />
                <div className="grid grid-cols-2 gap-2.5 text-sm tabular-nums">
                  <div className="bg-[#F5F7FA] p-2.5 rounded border border-[#E2E8F0]">
                    <span className="text-[#64748B] block">ICU Beds</span>
                    <strong className="text-base">
                      {selectedHospital.resources?.icu_available ?? 0} /{' '}
                      {selectedHospital.resources?.icu_total ?? 0}
                    </strong>
                  </div>
                  <div className="bg-[#F5F7FA] p-2.5 rounded border border-[#E2E8F0]">
                    <span className="text-[#64748B] block">Ventilators</span>
                    <strong className="text-base">
                      {selectedHospital.resources?.ventilators_available ?? 0} /{' '}
                      {selectedHospital.resources?.ventilators_total ?? 0}
                    </strong>
                  </div>
                </div>
                <a
                  href={`tel:${selectedHospital.contact_number}`}
                  className="inline-flex items-center justify-center gap-2 w-full py-2 rounded bg-[#16324F] text-white text-[15px] font-medium"
                >
                  <Phone className="h-4 w-4" /> {selectedHospital.contact_number}
                </a>
              </>
            ) : selectedAmbulance ? (
              <>
                <CardHeader
                  title={selectedAmbulance.vehicle_number}
                  subtitle={`${selectedAmbulance.driver_name} • ${selectedAmbulance.ambulance_type || 'ALS'}`}
                  icon={<Truck className="h-5 w-5 text-[#0D9488]" />}
                />
                <div className="text-[15px] space-y-1.5 tabular-nums">
                  <div className="flex justify-between">
                    <span className="text-[#64748B]">Connection</span>
                    <strong>{selectedAmbulance.connection_status || 'OFFLINE'}</strong>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-[#64748B]">Speed / Bearing</span>
                    <strong>
                      {Math.round(selectedAmbulance.last_speed ?? 0)} km/h •{' '}
                      {Math.round(selectedAmbulance.last_heading ?? 0)}°
                    </strong>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-[#64748B]">Coordinates</span>
                    <span>
                      {selectedAmbulance.current_latitude.toFixed(4)},{' '}
                      {selectedAmbulance.current_longitude.toFixed(4)}
                    </span>
                  </div>
                </div>
                <a
                  href={`tel:${selectedAmbulance.driver_phone}`}
                  className="inline-flex items-center justify-center gap-2 w-full py-2 rounded bg-[#16324F] text-white text-[15px] font-medium"
                >
                  <Phone className="h-4 w-4" /> Call {selectedAmbulance.driver_phone}
                </a>
              </>
            ) : selectedReferral ? (
              <>
                <div className="flex items-center justify-between gap-2 pb-2 border-b border-[#E2E8F0]">
                  <span className="text-base font-semibold text-[#16324F]">
                    {selectedReferral.referral_code}
                  </span>
                  <StatusBadge status={selectedReferral.status} />
                </div>
                <div className="text-[15px] space-y-1.5">
                  <p className="font-semibold text-[#1E293B]">
                    {selectedReferral.patient?.name || 'Patient'} ({selectedReferral.emergency_type})
                  </p>
                  <p className="text-sm text-[#64748B]">
                    Destination:{' '}
                    <strong className="text-[#1E293B]">
                      {selectedReferral.hospital?.name || 'Pending'}
                    </strong>
                  </p>
                  <p className="text-sm text-[#64748B] tabular-nums">
                    SpO2 <strong className="text-[#DC2626]">{selectedReferral.spo2 ?? '—'}%</strong> • HR{' '}
                    <strong>{selectedReferral.heart_rate ?? '—'}</strong>
                  </p>
                </div>
                <Link
                  to={`/phc/track/${selectedReferral.id}`}
                  className="inline-flex items-center justify-center gap-1.5 w-full py-2 rounded bg-[#0D9488] hover:bg-[#0F766E] text-white text-[15px] font-medium"
                >
                  Open Referral Timeline <ExternalLink className="h-4 w-4" />
                </Link>
              </>
            ) : (
              <p className="text-base text-[#64748B] text-center py-4">
                Select any referral, ambulance, or hospital marker to inspect details.
              </p>
            )}
          </Card>

          <Card padding="sm" className="flex-1 flex flex-col min-h-0">
            <CardHeader
              title="Live Audit & Alert Feed"
              icon={<Clock className="h-5 w-5 text-[#16324F]" />}
            />
            <div className="flex-1 overflow-y-auto space-y-2.5 pr-1">
              {(data?.recent_events || []).length === 0 ? (
                <p className="text-base text-[#64748B] text-center py-6">No events logged yet.</p>
              ) : (
                data.recent_events.map((ev: any) => (
                  <div
                    key={ev.id}
                    className="p-3 bg-[#F5F7FA] rounded border border-[#E2E8F0] text-sm space-y-1"
                  >
                    <div className="flex items-center justify-between gap-2 font-semibold text-[#16324F]">
                      <span className="truncate">{ev.event_type.replace(/_/g, ' ')}</span>
                      <span className="text-sm text-[#64748B] tabular-nums shrink-0">
                        {new Date(ev.timestamp).toLocaleTimeString()}
                      </span>
                    </div>
                    <p className="text-[#1E293B] leading-snug">{ev.description}</p>
                    {ev.actor_name && (
                      <p className="text-sm text-[#64748B]">By: {ev.actor_name}</p>
                    )}
                  </div>
                ))
              )}
            </div>
          </Card>
        </div>
      </div>

      {analytics && (
        <Card>
          <CardHeader
            title="Network Analytics & Performance Report"
            subtitle="Live clinical referral outcomes, turnaround time, and ICU utilization"
            icon={<BarChart3 className="h-5 w-5 text-[#0D9488]" />}
            action={
              <Button
                variant="secondary"
                size="sm"
                onClick={async () => {
                  const blob = await commandCenterApi.exportAnalyticsCsv();
                  const url = URL.createObjectURL(blob);
                  const a = document.createElement('a');
                  a.href = url;
                  a.download = 'ruralcare-analytics-report.csv';
                  a.click();
                  URL.revokeObjectURL(url);
                }}
                leftIcon={<Download className="h-4 w-4 text-[#0D9488]" />}
              >
                Export CSV Report
              </Button>
            }
          />
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 tabular-nums">
            <div className="bg-[#F5F7FA] border border-[#E2E8F0] rounded-md p-3.5">
              <div className="text-sm text-[#64748B]">Success Rate</div>
              <div className="text-2xl font-semibold text-[#16A34A] mt-1">
                {analytics.success_rate_pct}%
              </div>
            </div>
            <div className="bg-[#F5F7FA] border border-[#E2E8F0] rounded-md p-3.5">
              <div className="text-sm text-[#64748B]">Avg Completion Time</div>
              <div className="text-2xl font-semibold text-[#16324F] mt-1">
                {analytics.avg_completion_minutes} min
              </div>
            </div>
            <div className="bg-[#F5F7FA] border border-[#E2E8F0] rounded-md p-3.5">
              <div className="text-sm text-[#64748B]">Reroute Evaluations</div>
              <div className="text-2xl font-semibold text-[#D97706] mt-1">
                {analytics.reroute_decisions_count}
              </div>
            </div>
            <div className="bg-[#F5F7FA] border border-[#E2E8F0] rounded-md p-3.5">
              <div className="text-sm text-[#64748B]">Total Referrals</div>
              <div className="text-2xl font-semibold text-[#1E293B] mt-1">
                {analytics.total_referrals}
              </div>
            </div>
          </div>
        </Card>
      )}

      <ConfirmDialog
        open={confirmReroute !== null}
        title={
          confirmReroute === 'APPROVE'
            ? `Authorize Reroute to ${pendingReroute?.recommended_hospital_name}?`
            : 'Decline Rerouting Recommendation?'
        }
        message={
          confirmReroute === 'APPROVE'
            ? 'Command authorization immediately redirects the assigned ambulance and updates hospital intake queues.'
            : 'Declining will discard this recommendation and evaluate alternative hospitals.'
        }
        confirmLabel={confirmReroute === 'APPROVE' ? 'Authorize Reroute' : 'Decline'}
        tone={confirmReroute === 'APPROVE' ? 'teal' : 'danger'}
        loading={busy}
        onConfirm={executeRerouteAction}
        onCancel={() => setConfirmReroute(null)}
      />
    </div>
  );
};
