import React, { useEffect, useState, useCallback, useMemo } from 'react';
import { commandCenterApi, hospitalApi } from '../../services/api';
import { LiveMap } from '../../components/LiveMap';
import { useWebSocketContext } from '../../contexts/WebSocketContext';
import { Ambulance, Hospital, PHCCenter } from '../../types';
import { matchesAmbulanceSearch, matchesHospitalSearch, matchesPhcSearch } from '../../utils/search';
import { Card, DashboardSkeleton, ErrorState, SearchBar } from '../../components/ui';
import { MapPin, Phone, Building2, Truck } from 'lucide-react';

export const LiveMapPage: React.FC = () => {
  const { lastEvent, reconnectVersion } = useWebSocketContext();
  const [data, setData] = useState<any>(null);
  const [hierarchy, setHierarchy] = useState<Record<string, Record<string, string[]>>>({});
  const [selectedState, setSelectedState] = useState('Maharashtra');
  const [selectedDistrict, setSelectedDistrict] = useState('Pune');
  const [selectedCity, setSelectedCity] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedHosp, setSelectedHosp] = useState<Hospital | null>(null);
  const [selectedAmb, setSelectedAmb] = useState<Ambulance | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadOverview = useCallback(async () => {
    try {
      setError(null);
      const filters: any = {};
      if (selectedState) filters.state = selectedState;
      if (selectedDistrict) filters.district = selectedDistrict;
      if (selectedCity) filters.city = selectedCity;
      const [res, hier] = await Promise.all([
        commandCenterApi.getOverview(filters),
        hospitalApi.getLocationHierarchy().catch(() => null),
      ]);
      setData(res);
      if (hier?.hierarchy) setHierarchy(hier.hierarchy);
    } catch (err: any) {
      setError(err?.response?.data?.detail || 'Failed to load GIS map telemetry.');
    } finally {
      setLoading(false);
    }
  }, [selectedState, selectedDistrict, selectedCity]);

  useEffect(() => {
    loadOverview();
  }, [loadOverview, reconnectVersion]);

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
    } else if (
      ['RESOURCE_CHANGED', 'REFERRAL_ACCEPTED', 'HOSPITAL_ACCEPTED', 'REROUTE_ACCEPTED'].includes(
        event_type
      )
    ) {
      loadOverview();
    }
  }, [lastEvent, loadOverview]);

  const filteredPhcs: PHCCenter[] = useMemo(
    () => (data?.phcs || []).filter((p: PHCCenter) => matchesPhcSearch(p, searchQuery)),
    [data?.phcs, searchQuery]
  );

  const filteredHospitals: Hospital[] = useMemo(
    () => (data?.hospitals || []).filter((h: Hospital) => matchesHospitalSearch(h, searchQuery)),
    [data?.hospitals, searchQuery]
  );

  const filteredAmbulances: Ambulance[] = useMemo(
    () => (data?.ambulances || []).filter((a: Ambulance) => matchesAmbulanceSearch(a, searchQuery)),
    [data?.ambulances, searchQuery]
  );

  const focusTargetKey = useMemo(() => {
    if (!searchQuery.trim()) return '';
    if (filteredHospitals.length === 1) return `hosp:${filteredHospitals[0].id}:${searchQuery.trim()}`;
    if (filteredAmbulances.length === 1) return `amb:${filteredAmbulances[0].id}:${searchQuery.trim()}`;
    return '';
  }, [searchQuery, filteredHospitals, filteredAmbulances]);

  const focusTarget = useMemo(() => {
    if (!focusTargetKey) return null;
    if (focusTargetKey.startsWith('hosp:') && filteredHospitals.length === 1) {
      return {
        lat: filteredHospitals[0].latitude,
        lon: filteredHospitals[0].longitude,
        zoom: 14,
        ts: Date.now(),
      };
    }
    if (focusTargetKey.startsWith('amb:') && filteredAmbulances.length === 1) {
      return {
        lat: filteredAmbulances[0].current_latitude,
        lon: filteredAmbulances[0].current_longitude,
        zoom: 14,
        ts: Date.now(),
      };
    }
    return null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusTargetKey]);

  if (loading) {
    return (
      <div className="p-6">
        <DashboardSkeleton />
      </div>
    );
  }

  const states = Object.keys(hierarchy);
  const districts =
    selectedState && hierarchy[selectedState] ? Object.keys(hierarchy[selectedState]) : [];
  const cities =
    selectedState && selectedDistrict && hierarchy[selectedState]?.[selectedDistrict]
      ? hierarchy[selectedState][selectedDistrict]
      : [];

  return (
    <div className="p-4 sm:p-5 space-y-4 h-[calc(100vh-72px)] flex flex-col">
      {error && <ErrorState message={error} onRetry={loadOverview} />}

      <Card padding="sm" className="flex flex-col xl:flex-row xl:items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-2.5">
          <MapPin className="h-5 w-5 text-[#0D9488] shrink-0" />
          <div>
            <h2 className="typo-card-title">
              {selectedDistrict || selectedState || 'India'} Live Operations GIS Map
            </h2>
            <p className="text-sm text-[#64748B]">
              Verified OpenStreetMap facilities and live ambulance GPS telemetry
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <SearchBar
            value={searchQuery}
            onChange={setSearchQuery}
            placeholder="Search hospitals, PHCs, ambulance MH12..."
            resultCount={filteredHospitals.length + filteredPhcs.length + filteredAmbulances.length}
            totalCount={
              (data?.hospitals?.length || 0) +
              (data?.phcs?.length || 0) +
              (data?.ambulances?.length || 0)
            }
            className="w-full sm:w-80"
          />

          <select
            value={selectedState}
            onChange={(e) => {
              setSelectedState(e.target.value);
              setSelectedDistrict('');
              setSelectedCity('');
            }}
            className="h-11 px-3 bg-[#F5F7FA] border border-[#E2E8F0] rounded text-[15px] font-medium"
          >
            <option value="">All States (India)</option>
            {states.map((st) => (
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
            className="h-11 px-3 bg-[#F5F7FA] border border-[#E2E8F0] rounded text-[15px] font-medium"
          >
            <option value="">All Districts</option>
            {districts.map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </select>

          <select
            value={selectedCity}
            onChange={(e) => setSelectedCity(e.target.value)}
            className="h-11 px-3 bg-[#F5F7FA] border border-[#E2E8F0] rounded text-[15px] font-medium"
          >
            <option value="">All Cities / Towns</option>
            {cities.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </div>
      </Card>

      <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div
          className={
            selectedHosp || selectedAmb
              ? 'lg:col-span-9 h-full min-h-[380px]'
              : 'lg:col-span-12 h-full min-h-[380px]'
          }
        >
          <LiveMap
            phcs={filteredPhcs}
            hospitals={filteredHospitals}
            ambulances={filteredAmbulances}
            center={[18.5204, 73.8567]}
            zoom={12}
            focusTarget={focusTarget}
            enableLayerFilters={true}
            onSelectHospital={(h) => {
              setSelectedHosp(h);
              setSelectedAmb(null);
            }}
            onSelectAmbulance={(a) => {
              setSelectedAmb(a);
              setSelectedHosp(null);
            }}
          />
        </div>

        {(selectedHosp || selectedAmb) && (
          <Card padding="md" className="lg:col-span-3 space-y-3 h-fit">
            {selectedHosp && (
              <>
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Building2 className="h-5 w-5 text-[#0D9488]" />
                    <h3 className="typo-card-title">{selectedHosp.name}</h3>
                  </div>
                  <button
                    type="button"
                    onClick={() => setSelectedHosp(null)}
                    className="text-sm text-[#64748B] hover:text-[#1E293B]"
                  >
                    Close
                  </button>
                </div>
                <p className="text-sm text-[#64748B]">
                  {selectedHosp.tier} • {selectedHosp.city || selectedHosp.district},{' '}
                  {selectedHosp.state}
                </p>
                {selectedHosp.resources && (
                  <div className="bg-[#F5F7FA] border border-[#E2E8F0] rounded p-3 text-[15px] space-y-1.5 tabular-nums">
                    <div className="flex justify-between">
                      <span>ICU Available</span>
                      <strong>
                        {selectedHosp.resources.icu_available} / {selectedHosp.resources.icu_total}
                      </strong>
                    </div>
                    <div className="flex justify-between">
                      <span>Ventilators</span>
                      <strong>
                        {selectedHosp.resources.ventilators_available} /{' '}
                        {selectedHosp.resources.ventilators_total}
                      </strong>
                    </div>
                    <div className="flex justify-between">
                      <span>Oxygen</span>
                      <strong>{selectedHosp.resources.oxygen_available ? 'Available' : 'Depleted'}</strong>
                    </div>
                  </div>
                )}
                <a
                  href={`tel:${selectedHosp.contact_number}`}
                  className="inline-flex items-center justify-center gap-2 w-full py-2.5 rounded bg-[#16324F] text-white text-[15px] font-medium"
                >
                  <Phone className="h-4 w-4" /> {selectedHosp.contact_number}
                </a>
              </>
            )}

            {selectedAmb && (
              <>
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Truck className="h-5 w-5 text-[#0D9488]" />
                    <h3 className="typo-card-title">{selectedAmb.vehicle_number}</h3>
                  </div>
                  <button
                    type="button"
                    onClick={() => setSelectedAmb(null)}
                    className="text-sm text-[#64748B] hover:text-[#1E293B]"
                  >
                    Close
                  </button>
                </div>
                <p className="text-sm text-[#64748B]">
                  {selectedAmb.driver_name} ({selectedAmb.ambulance_type || 'ALS'})
                </p>
                <div className="bg-[#F5F7FA] border border-[#E2E8F0] rounded p-3 text-[15px] space-y-1.5 tabular-nums">
                  <div className="flex justify-between">
                    <span>Status</span>
                    <strong>{selectedAmb.connection_status || 'OFFLINE'}</strong>
                  </div>
                  <div className="flex justify-between">
                    <span>Speed</span>
                    <strong>{Math.round(selectedAmb.last_speed ?? 0)} km/h</strong>
                  </div>
                  <div className="flex justify-between">
                    <span>Heading</span>
                    <strong>{Math.round(selectedAmb.last_heading ?? 0)}°</strong>
                  </div>
                </div>
                <a
                  href={`tel:${selectedAmb.driver_phone}`}
                  className="inline-flex items-center justify-center gap-2 w-full py-2.5 rounded bg-[#16324F] text-white text-[15px] font-medium"
                >
                  <Phone className="h-4 w-4" /> Call {selectedAmb.driver_phone}
                </a>
              </>
            )}
          </Card>
        )}
      </div>
    </div>
  );
};
