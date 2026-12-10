import React, { useEffect, useState, useCallback, useMemo } from 'react';
import { Link } from 'react-router-dom';
import {
  Plus,
  Building2,
  MapPin,
  ArrowRight,
  Activity,
  Clock,
  AlertTriangle,
  CheckCircle2,
  Truck,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { useWebSocketContext } from '../../contexts/WebSocketContext';
import { phcApi, hospitalApi, referralApi } from '../../services/api';
import { PHCCenter, Hospital, Referral } from '../../types';
import { haversineDistanceKm } from '../../utils/geo';
import { matchesHospitalSearch, matchesReferralSearch } from '../../utils/search';
import { StatusBadge } from '../../components/StatusBadge';
import { GoldenHourBadge, SbarHandoverCard } from '../../components/ClinicalInsights';
import { CompletedRecordsPanel } from '../../components/CompletedRecordsPanel';
import { AlertBanner } from '../../components/AlertBanner';
import {
  Button,
  Card,
  CardHeader,
  StatCard,
  SearchBar,
  DashboardSkeleton,
  EmptyState,
  ErrorState,
} from '../../components/ui';

export const PHCDashboard: React.FC = () => {
  const { user } = useAuth();
  const { lastEvent, reconnectVersion } = useWebSocketContext();
  const [phc, setPhc] = useState<PHCCenter | null>(null);
  const [hospitals, setHospitals] = useState<Hospital[]>([]);
  const [referrals, setReferrals] = useState<Referral[]>([]);
  const [searchTerm, setSearchTerm] = useState('');
  const [hospitalSearch, setHospitalSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    try {
      setError(null);
      let currentPhc: PHCCenter | null = null;
      if (user?.associated_entity_id) {
        currentPhc = await phcApi.getCenter(user.associated_entity_id);
      } else {
        const phcs = await phcApi.getCenters({ state: 'Maharashtra', district: 'Pune' });
        if (phcs.length > 0) currentPhc = phcs[0];
      }
      setPhc(currentPhc);

      const hospData = await hospitalApi.getHospitals(true, {
        state: 'Maharashtra',
        district: 'Pune',
      });
      setHospitals(hospData);

      if (currentPhc) {
        const refs = await referralApi.getForPhc(currentPhc.id);
        setReferrals(refs);
      }
    } catch (err: any) {
      setError(err?.response?.data?.detail || 'Unable to load PHC referrals and hospital directory.');
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    loadData();
  }, [loadData, reconnectVersion]);

  useEffect(() => {
    if (!lastEvent) return;
    const { event_type, data } = lastEvent;

    if (event_type === 'RESOURCE_CHANGED' && data?.hospital_id) {
      setHospitals((prev) =>
        prev.map((h) =>
          h.id === data.hospital_id && h.resources
            ? {
                ...h,
                resources: {
                  ...h.resources,
                  icu_available: data.icu_available ?? h.resources.icu_available,
                  icu_reserved: data.icu_reserved ?? h.resources.icu_reserved,
                  ventilators_available:
                    data.ventilators_available ?? h.resources.ventilators_available,
                  oxygen_available: data.oxygen_available ?? h.resources.oxygen_available,
                  emergency_doctors_available:
                    data.emergency_doctors_available ?? h.resources.emergency_doctors_available,
                },
              }
            : h
        )
      );
    } else if (event_type !== 'AMBULANCE_LOCATION_UPDATED') {
      loadData();
    }
  }, [lastEvent, loadData]);

  const metrics = useMemo(() => {
    const active = referrals.filter((r) => !['COMPLETED', 'CANCELLED'].includes(r.status));
    const awaiting = referrals.filter((r) =>
      ['PENDING', 'HOSPITAL_ACCEPTED', 'ACCEPTED', 'AMBULANCE_ASSIGNED'].includes(r.status)
    );
    const critical = active.filter(
      (r) =>
        r.priority === 'CRITICAL' ||
        ['AT_RISK', 'REROUTING', 'CONNECTION_LOST'].includes(r.status)
    );
    const completed = referrals.filter((r) => r.status === 'COMPLETED');
    return { active, awaiting, critical, completed };
  }, [referrals]);

  const atRiskAlerts = useMemo(
    () => referrals.filter((r) => ['AT_RISK', 'REROUTING', 'CONNECTION_LOST'].includes(r.status)),
    [referrals]
  );

  const filteredReferrals = useMemo(
    () => referrals.filter((r) => matchesReferralSearch(r, searchTerm)),
    [referrals, searchTerm]
  );

  const filteredHospitals = useMemo(() => {
    const list = hospitals.filter((h) => matchesHospitalSearch(h, hospitalSearch));
    if (!phc) return list;
    return [...list].sort(
      (a, b) =>
        haversineDistanceKm(phc.latitude, phc.longitude, a.latitude, a.longitude) -
        haversineDistanceKm(phc.latitude, phc.longitude, b.latitude, b.longitude)
    );
  }, [hospitals, hospitalSearch, phc]);

  if (loading) {
    return (
      <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6">
        <DashboardSkeleton />
      </div>
    );
  }

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6 space-y-6">
      {error && <ErrorState message={error} onRetry={loadData} />}

      {/* Facility Context Bar */}
      <Card padding="md" className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-2.5">
            <span className="text-sm font-semibold text-[#0D9488] bg-[#F0FDFA] border border-[#CCFBF1] px-3 py-0.5 rounded">
              Primary Health Centre
            </span>
            <span className="text-sm text-[#64748B] flex items-center gap-1.5">
              <MapPin className="h-4 w-4 text-[#0D9488]" />
              {phc?.city || phc?.district || 'Pune'}, {phc?.state || 'Maharashtra'}
            </span>
          </div>
          <h2 className="typo-section-title">{phc?.name || 'Primary Health Centre'}</h2>
          <p className="text-sm text-[#64748B]">Contact Desk: {phc?.contact_number || '—'}</p>
        </div>

        <Link to="/phc/create-referral">
          <Button variant="teal" size="lg" leftIcon={<Plus className="h-5 w-5" />}>
            Create New Referral
          </Button>
        </Link>
      </Card>

      {/* Critical Operational Alerts */}
      {atRiskAlerts.map((alertRef) => (
        <AlertBanner
          key={alertRef.id}
          type="error"
          title={`Critical Transfer Alert: ${alertRef.referral_code} (${alertRef.status.replace(/_/g, ' ')})`}
          message={`Patient ${alertRef.patient?.name || 'Patient'} en route to ${
            alertRef.hospital?.name || 'receiving hospital'
          } requires immediate review or reroute decision.`}
          actionText="Open Live Tracker"
          onAction={() => {
            window.location.href = `/phc/track/${alertRef.id}`;
          }}
        />
      ))}

      {/* Operational KPIs */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard
          label="Active Referrals"
          value={metrics.active.length}
          helper="Open emergency cases"
          icon={<Activity className="h-5 w-5 text-[#0D9488]" />}
          tone="teal"
        />
        <StatCard
          label="Awaiting Transfer"
          value={metrics.awaiting.length}
          helper="Pending match or pickup"
          icon={<Clock className="h-5 w-5 text-[#D97706]" />}
          tone={metrics.awaiting.length > 0 ? 'warning' : 'default'}
        />
        <StatCard
          label="Critical Priority"
          value={metrics.critical.length}
          helper="High-acuity or at-risk"
          icon={<AlertTriangle className="h-5 w-5 text-[#DC2626]" />}
          tone={metrics.critical.length > 0 ? 'danger' : 'default'}
        />
        <StatCard
          label="Recently Completed"
          value={metrics.completed.length}
          helper="Admitted at hospitals"
          icon={<CheckCircle2 className="h-5 w-5 text-[#16A34A]" />}
          tone="success"
        />
      </div>

      {/* Referrals Queue */}
      <Card>
        <CardHeader
          title="PHC Referral Queue"
          subtitle="Active dispatches, ambulance assignments, and completed transfers"
          icon={<Activity className="h-5 w-5 text-[#0D9488]" />}
          action={
            <SearchBar
              value={searchTerm}
              onChange={setSearchTerm}
              placeholder="Search patient, referral code, or speak..."
              resultCount={filteredReferrals.length}
              totalCount={referrals.length}
              className="w-full sm:w-96"
            />
          }
        />

        {filteredReferrals.length === 0 ? (
          <EmptyState
            title={searchTerm ? 'No referrals match your search' : 'No referrals initiated yet'}
            description={
              searchTerm
                ? `No records matched “${searchTerm}”. Try another term or clear the search.`
                : 'Create a new emergency referral to match a patient with an appropriate hospital.'
            }
            action={
              searchTerm ? (
                <Button variant="secondary" size="sm" onClick={() => setSearchTerm('')}>
                  Clear Search
                </Button>
              ) : (
                <Link to="/phc/create-referral">
                  <Button variant="teal" size="md" leftIcon={<Plus className="h-4 w-4" />}>
                    Create Emergency Referral
                  </Button>
                </Link>
              )
            }
          />
        ) : (
          <div className="divide-y divide-[#E2E8F0]">
            {filteredReferrals.map((ref) => {
              const needsSelection = ref.status === 'PENDING' && !ref.assigned_hospital_id;
              return (
                <div
                  key={ref.id}
                  className="py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                >
                  <div className="space-y-1.5 min-w-0">
                    <div className="flex flex-wrap items-center gap-2.5">
                      <span className="font-semibold text-base text-[#16324F] tabular-nums">
                        {ref.referral_code}
                      </span>
                      <StatusBadge status={ref.status} />
                      <span
                        className={`text-sm font-semibold px-2.5 py-0.5 rounded border ${
                          ref.priority === 'CRITICAL'
                            ? 'bg-red-50 text-[#DC2626] border-red-200'
                            : 'bg-amber-50 text-[#D97706] border-amber-200'
                        }`}
                      >
                        {ref.priority}
                      </span>
                    </div>
                    <p className="text-base text-[#1E293B]">
                      <strong>{ref.patient?.name || 'Patient'}</strong>
                      {ref.patient ? ` (${ref.patient.age} yrs, ${ref.patient.gender})` : ''} —{' '}
                      <span className="text-[#64748B]">{ref.emergency_type}</span>
                    </p>
                    <div className="flex flex-wrap items-center gap-4 text-sm text-[#64748B]">
                      <span>
                        Destination:{' '}
                        <strong className="text-[#1E293B]">
                          {ref.hospital?.name || 'Awaiting Hospital Selection'}
                        </strong>
                      </span>
                      {ref.assigned_ambulance_id && (
                        <span className="inline-flex items-center gap-1.5 text-[#0D9488] font-medium">
                          <Truck className="h-4 w-4" /> Ambulance Dispatched
                        </span>
                      )}
                      <span className="tabular-nums">
                        Created {new Date(ref.created_at).toLocaleTimeString()}
                      </span>
                      <GoldenHourBadge createdAt={ref.created_at} status={ref.status} />
                    </div>
                    <SbarHandoverCard referral={ref} />
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <Link
                      to={
                        needsSelection
                          ? `/phc/recommendations/${ref.id}`
                          : `/phc/track/${ref.id}`
                      }
                    >
                      <Button
                        variant={needsSelection ? 'teal' : 'primary'}
                        size="md"
                        rightIcon={<ArrowRight className="h-4 w-4" />}
                      >
                        {needsSelection ? 'Select Hospital' : 'Track Live'}
                      </Button>
                    </Link>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </Card>

      {/* Regional Network Hospitals Live Capability Grid */}
      <div className="space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div>
            <h2 className="typo-section-title flex items-center gap-2">
              <Building2 className="h-5 w-5 text-[#16324F]" />
              Regional Hospital Readiness ({filteredHospitals.length})
            </h2>
            <p className="text-sm text-[#64748B] mt-0.5">
              Sorted by proximity to {phc?.name || 'PHC'}. Search by city, hospital name, or resource (e.g. “ICU beds in Pune”).
            </p>
          </div>
          <SearchBar
            value={hospitalSearch}
            onChange={setHospitalSearch}
            placeholder="Find hospitals in Pune with ICU beds..."
            resultCount={filteredHospitals.length}
            totalCount={hospitals.length}
            className="w-full lg:w-[420px]"
          />
        </div>

        {filteredHospitals.length === 0 ? (
          <EmptyState
            title="No matching hospitals found"
            description={`No hospitals matched “${hospitalSearch}”. Clear search or adjust your query.`}
            action={
              <Button variant="secondary" size="sm" onClick={() => setHospitalSearch('')}>
                Clear Filter
              </Button>
            }
          />
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {filteredHospitals.slice(0, 12).map((hosp) => {
              const distKm = phc
                ? Number(
                    haversineDistanceKm(
                      phc.latitude,
                      phc.longitude,
                      hosp.latitude,
                      hosp.longitude
                    ).toFixed(1)
                  )
                : null;
              const icuAvail = hosp.resources?.icu_available ?? 0;
              const ventAvail = hosp.resources?.ventilators_available ?? 0;
              const o2Avail = hosp.resources?.oxygen_available ?? false;

              return (
                <Card key={hosp.id} padding="md" className="space-y-3.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <h3 className="typo-card-title truncate">{hosp.name}</h3>
                      <p className="text-sm text-[#64748B] mt-0.5">
                        {hosp.tier} • {hosp.city || hosp.district}
                      </p>
                    </div>
                    <span
                      className={`text-sm font-medium px-2.5 py-0.5 rounded border shrink-0 ${
                        hosp.is_demo
                          ? 'bg-amber-50 text-[#D97706] border-amber-200'
                          : icuAvail > 0 && o2Avail
                          ? 'bg-green-50 text-[#16A34A] border-green-200'
                          : 'bg-red-50 text-[#DC2626] border-red-200'
                      }`}
                    >
                      {hosp.is_demo ? 'Demo' : icuAvail > 0 && o2Avail ? 'ICU Ready' : 'Constrained'}
                    </span>
                  </div>

                  {hosp.resources && (
                    <div className="grid grid-cols-3 gap-2.5 text-sm tabular-nums">
                      <div className="bg-[#F5F7FA] border border-[#E2E8F0] rounded p-2.5">
                        <div className="text-[#64748B]">ICU</div>
                        <div
                          className={`font-semibold text-base mt-0.5 ${
                            icuAvail > 0 ? 'text-[#16A34A]' : 'text-[#DC2626]'
                          }`}
                        >
                          {icuAvail}/{hosp.resources.icu_total}
                        </div>
                      </div>
                      <div className="bg-[#F5F7FA] border border-[#E2E8F0] rounded p-2.5">
                        <div className="text-[#64748B]">Ventilators</div>
                        <div
                          className={`font-semibold text-base mt-0.5 ${
                            ventAvail > 0 ? 'text-[#16A34A]' : 'text-[#D97706]'
                          }`}
                        >
                          {ventAvail}/{hosp.resources.ventilators_total}
                        </div>
                      </div>
                      <div className="bg-[#F5F7FA] border border-[#E2E8F0] rounded p-2.5">
                        <div className="text-[#64748B]">Oxygen</div>
                        <div
                          className={`font-semibold text-base mt-0.5 ${
                            o2Avail ? 'text-[#16A34A]' : 'text-[#DC2626]'
                          }`}
                        >
                          {o2Avail ? 'Yes' : 'Low'}
                        </div>
                      </div>
                    </div>
                  )}

                  {distKm !== null && (
                    <div className="pt-2.5 border-t border-[#E2E8F0] flex justify-between text-sm text-[#64748B] tabular-nums">
                      <span>Straight-line: ~{distKm} km</span>
                      <span>Doctors: {hosp.resources?.emergency_doctors_available ?? 0}</span>
                    </div>
                  )}
                </Card>
              );
            })}
          </div>
        )}
      </div>

      <CompletedRecordsPanel
        entityType="phc"
        entityId={user?.associated_entity_id || 'phc-shirur-01'}
        title="PHC Completed Transfers (Day / Month / Year)"
      />
    </div>
  );
};
