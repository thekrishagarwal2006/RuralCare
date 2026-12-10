import React, { useEffect, useState, useCallback, useMemo } from 'react';
import { Link } from 'react-router-dom';
import {
  Activity,
  Truck,
  ArrowRight,
  Clock,
  CheckCircle2,
  AlertTriangle,
  ShieldCheck,
  XCircle,
  Boxes,
  Stethoscope,
  Building2,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { useWebSocketContext } from '../../contexts/WebSocketContext';
import { ambulanceApi, hospitalApi, referralApi, reroutingApi } from '../../services/api';
import { Ambulance, Hospital, HospitalResource, Referral } from '../../types';
import { matchesReferralSearch } from '../../utils/search';
import { GoldenHourBadge, SbarHandoverCard, SurgeForecastBanner } from '../../components/ClinicalInsights';
import { CompletedRecordsPanel } from '../../components/CompletedRecordsPanel';
import { StatusBadge } from '../../components/StatusBadge';
import { AlertBanner } from '../../components/AlertBanner';
import {
  Button,
  Card,
  CardHeader,
  ConfirmDialog,
  DashboardSkeleton,
  EmptyState,
  ErrorState,
  SearchBar,
} from '../../components/ui';

const CapacityBar: React.FC<{
  label: string;
  available: number;
  occupied: number;
  reserved?: number;
  total: number;
}> = ({ label, available, occupied, reserved = 0, total }) => {
  const safeTotal = Math.max(1, total);
  const occPct = Math.min(100, Math.round((occupied / safeTotal) * 100));
  const rsvPct = Math.min(100 - occPct, Math.round((reserved / safeTotal) * 100));
  const statusTone =
    available <= 0 ? 'text-[#DC2626]' : available <= 2 ? 'text-[#D97706]' : 'text-[#16A34A]';

  return (
    <div className="bg-white border border-[#E2E8F0] rounded-lg p-5 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[15px] font-medium text-[#64748B]">{label}</span>
        <span className={`text-sm font-semibold tabular-nums ${statusTone}`}>
          {available} available
        </span>
      </div>

      <div className="flex items-baseline justify-between tabular-nums gap-2">
        <span className={`typo-stat ${statusTone}`}>{available}</span>
        <span className="text-sm text-[#64748B]">
          Occ: <strong className="text-[#1E293B]">{occupied}</strong>
          {reserved > 0 ? ` • Rsv: ${reserved}` : ''} / {total}
        </span>
      </div>

      <div className="w-full h-2.5 bg-[#F5F7FA] border border-[#E2E8F0] rounded-full overflow-hidden flex">
        <div className="h-full bg-[#16324F]" style={{ width: `${occPct}%` }} />
        {rsvPct > 0 && <div className="h-full bg-[#D97706]" style={{ width: `${rsvPct}%` }} />}
      </div>
    </div>
  );
};

export const HospitalDashboard: React.FC = () => {
  const { user } = useAuth();
  const { lastEvent, reconnectVersion } = useWebSocketContext();

  const isHospitalLocked = user?.role === 'HOSPITAL_STAFF' && Boolean(user.associated_entity_id);
  const [selectedHospId, setSelectedHospId] = useState<string>(user?.associated_entity_id || '');

  const [allHospitals, setAllHospitals] = useState<Hospital[]>([]);
  const [hospital, setHospital] = useState<Hospital | null>(null);
  const [resources, setResources] = useState<HospitalResource | null>(null);
  const [hospStats, setHospStats] = useState<any>(null);
  const [incoming, setIncoming] = useState<Referral[]>([]);
  const [ambTelemetry, setAmbTelemetry] = useState<Record<string, Ambulance>>({});
  const [searchQuery, setSearchQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notification, setNotification] = useState<string | null>(null);
  const [actionBusy, setActionBusy] = useState<string | null>(null);
  const [rejectTarget, setRejectTarget] = useState<Referral | null>(null);

  const loadHospitalData = useCallback(
    async (hId?: string) => {
      try {
        setError(null);
        const hospitalsList = await hospitalApi.getHospitals();
        setAllHospitals(hospitalsList);

        const targetId =
          isHospitalLocked && user?.associated_entity_id
            ? user.associated_entity_id
            : hId || selectedHospId || hospitalsList[0]?.id;

        if (!targetId) {
          setLoading(false);
          return;
        }
        if (targetId !== selectedHospId) {
          setSelectedHospId(targetId);
        }

        const [hospData, resData, incData, statsData] = await Promise.all([
          hospitalApi.getHospital(targetId),
          hospitalApi.getResources(targetId),
          referralApi.getIncomingForHospital(targetId),
          hospitalApi.getStats(targetId).catch(() => null),
        ]);
        setHospital(hospData);
        setResources(resData);
        setIncoming(incData);
        if (statsData) setHospStats(statsData);

        const ambIds = Array.from(
          new Set(incData.map((r) => r.assigned_ambulance_id).filter(Boolean) as string[])
        );
        if (ambIds.length > 0) {
          const ambList = await Promise.all(
            ambIds.map((aid) => ambulanceApi.getAmbulance(aid).catch(() => null))
          );
          const map: Record<string, Ambulance> = {};
          ambList.forEach((a) => {
            if (a) map[a.id] = a;
          });
          setAmbTelemetry(map);
        } else {
          setAmbTelemetry({});
        }
      } catch (err: any) {
        setError(err?.response?.data?.detail || 'Unable to load hospital operations data.');
      } finally {
        setLoading(false);
      }
    },
    [isHospitalLocked, user?.associated_entity_id, selectedHospId]
  );

  useEffect(() => {
    loadHospitalData(selectedHospId);
  }, [selectedHospId, reconnectVersion, loadHospitalData]);

  useEffect(() => {
    if (!lastEvent) return;
    const { event_type, data } = lastEvent;

    if (
      event_type === 'AMBULANCE_LOCATION_UPDATED' &&
      data?.ambulance_id &&
      ambTelemetry[data.ambulance_id]
    ) {
      setAmbTelemetry((prev) => ({
        ...prev,
        [data.ambulance_id]: {
          ...prev[data.ambulance_id],
          current_latitude: data.latitude,
          current_longitude: data.longitude,
          last_speed: data.speed,
          last_location_at: data.timestamp,
          connection_status: data.connection_status || 'ONLINE',
        },
      }));
      return;
    }

    if (
      [
        'REFERRAL_ACCEPTED',
        'REROUTED_REFERRAL_INCOMING',
        'REFERRAL_CREATED',
        'HOSPITAL_ACCEPTED',
      ].includes(event_type)
    ) {
      if (
        !isHospitalLocked ||
        data?.hospital_id === selectedHospId ||
        data?.new_hospital_id === selectedHospId
      ) {
        setNotification(
          `Incoming emergency referral ${data?.referral_code || ''} routed to ${
            data?.new_hospital_name || data?.hospital_name || hospital?.name || 'your ER'
          }.`
        );
      }
    }

    if (event_type !== 'AMBULANCE_LOCATION_UPDATED') {
      loadHospitalData(selectedHospId);
    }
  }, [lastEvent]);

  const freshness = useMemo(() => {
    if (!resources?.last_updated) return { isStale: true, label: 'No timestamp' };
    const ageMin = (Date.now() - new Date(resources.last_updated).getTime()) / 60000;
    return {
      isStale: ageMin > 15,
      label: new Date(resources.last_updated).toLocaleString(),
      ageMin: Math.max(0, Math.round(ageMin)),
    };
  }, [resources?.last_updated]);

  const filteredIncoming = useMemo(
    () => incoming.filter((r) => matchesReferralSearch(r, searchQuery)),
    [incoming, searchQuery]
  );

  const pendingRequests = useMemo(
    () => incoming.filter((r) => ['PENDING', 'HOSPITAL_ACCEPTED', 'REROUTING'].includes(r.status)),
    [incoming]
  );

  const activeEnRoute = useMemo(
    () =>
      incoming.filter((r) =>
        [
          'ACCEPTED',
          'AMBULANCE_ASSIGNED',
          'IN_TRANSIT',
          'AT_RISK',
          'ARRIVED',
          'CONNECTION_LOST',
        ].includes(r.status)
      ),
    [incoming]
  );

  const handleConfirmIntake = async (ref: Referral) => {
    setActionBusy(ref.id);
    try {
      if (ref.status === 'REROUTING') {
        await reroutingApi.confirmHospital(ref.id);
      } else {
        await referralApi.hospitalDecision(ref.id, 'ACCEPT');
      }
      await loadHospitalData(selectedHospId);
    } catch (e: any) {
      alert(e?.response?.data?.detail || 'Failed to confirm readiness');
    } finally {
      setActionBusy(null);
    }
  };

  const handleRejectConfirmed = async () => {
    if (!rejectTarget) return;
    setActionBusy(rejectTarget.id);
    try {
      await referralApi.hospitalDecision(
        rejectTarget.id,
        'REJECT',
        'ER capacity unavailable on arrival check'
      );
      setRejectTarget(null);
      await loadHospitalData(selectedHospId);
    } catch (e: any) {
      alert(e?.response?.data?.detail || 'Failed to decline referral');
    } finally {
      setActionBusy(null);
    }
  };

  if (loading) {
    return (
      <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6">
        <DashboardSkeleton />
      </div>
    );
  }

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6 space-y-6">
      {error && <ErrorState message={error} onRetry={() => loadHospitalData(selectedHospId)} />}

      {notification && (
        <AlertBanner
          type="info"
          title="Incoming Emergency Referral Alert"
          message={notification}
          actionText="Acknowledge"
          onAction={() => setNotification(null)}
        />
      )}

      <SurgeForecastBanner
        forecast={hospStats?.surge_forecast}
        title="Predictive ICU Bottleneck Alert"
      />

      {/* Facility Header */}
      <Card padding="md" className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-2.5">
            <span className="text-sm font-semibold text-[#16324F] bg-[#EEF3F8] border border-[#D9E3EE] px-2.5 py-0.5 rounded">
              Hospital Operations
            </span>
            {hospital?.tier && (
              <span className="text-sm text-[#64748B]">
                {hospital.tier} • {hospital.city || hospital.district}
              </span>
            )}
            <span
              className={`inline-flex items-center gap-1.5 text-sm font-medium px-2.5 py-0.5 rounded border ${
                freshness.isStale
                  ? 'bg-amber-50 text-[#D97706] border-amber-200'
                  : 'bg-green-50 text-[#16A34A] border-green-200'
              }`}
            >
              <Clock className="h-3.5 w-3.5" />
              {freshness.isStale
                ? `Resource data stale (${freshness.ageMin ?? '--'}m ago)`
                : 'Resource telemetry current'}
            </span>
          </div>
          <h2 className="typo-section-title">{hospital?.name || 'Hospital'}</h2>
          <p className="text-sm text-[#64748B]">Last inventory update: {freshness.label}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {!isHospitalLocked && (
            <select
              value={selectedHospId}
              onChange={(e) => setSelectedHospId(e.target.value)}
              className="h-11 px-3.5 bg-white border border-[#E2E8F0] rounded-lg text-[15px] font-medium text-[#1E293B]"
            >
              {allHospitals.map((h) => (
                <option key={h.id} value={h.id}>
                  {h.name}
                </option>
              ))}
            </select>
          )}
          <Link to={`/hospital/resources?hospital_id=${selectedHospId}`}>
            <Button variant="primary" size="md" leftIcon={<Boxes className="h-4 w-4" />}>
              Update Resources
            </Button>
          </Link>
        </div>
      </Card>

      {/* Resource Progress Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <CapacityBar
          label="ICU Beds"
          available={resources?.icu_available ?? 0}
          occupied={resources?.icu_occupied ?? 0}
          reserved={resources?.icu_reserved ?? 0}
          total={resources?.icu_total ?? 0}
        />
        <CapacityBar
          label="General Ward Beds"
          available={resources?.general_beds_available ?? 0}
          occupied={resources?.general_beds_occupied ?? 0}
          total={resources?.general_beds_total ?? 0}
        />
        <CapacityBar
          label="Ventilators"
          available={resources?.ventilators_available ?? 0}
          occupied={resources?.ventilators_occupied ?? 0}
          reserved={resources?.ventilators_reserved ?? 0}
          total={resources?.ventilators_total ?? 0}
        />
        <Card padding="md" className="space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-[15px] font-medium text-[#64748B]">Oxygen &amp; Staffing</span>
            <Stethoscope className="h-5 w-5 text-[#0D9488]" />
          </div>
          <div className="flex items-center justify-between text-sm">
            <span className="text-[#64748B]">Oxygen Supply</span>
            <span
              className={`inline-flex items-center gap-1.5 font-semibold px-2.5 py-0.5 rounded border ${
                resources?.oxygen_available
                  ? 'bg-green-50 text-[#16A34A] border-green-200'
                  : 'bg-red-50 text-[#DC2626] border-red-200'
              }`}
            >
              {resources?.oxygen_available ? (
                <CheckCircle2 className="h-3.5 w-3.5" />
              ) : (
                <AlertTriangle className="h-3.5 w-3.5" />
              )}
              {resources?.oxygen_available ? 'Available' : 'Depleted'}
            </span>
          </div>
          <div className="flex items-center justify-between text-sm tabular-nums pt-2 border-t border-[#E2E8F0]">
            <span className="text-[#64748B]">Emergency Doctors</span>
            <strong className="text-[#1E293B] text-base">
              {resources?.emergency_doctors_available ?? 0} on duty
            </strong>
          </div>
          <div className="flex items-center justify-between text-sm tabular-nums">
            <span className="text-[#64748B]">Specialists</span>
            <strong className="text-[#1E293B] text-base">
              {resources?.specialists_available ?? 0} on call
            </strong>
          </div>
        </Card>
      </div>

      {/* Incoming Referrals & Ambulances */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <Card className="lg:col-span-7">
          <CardHeader
            title={`Pending & Incoming Referrals (${filteredIncoming.length})`}
            subtitle="Confirm ER readiness or manage incoming patient admissions"
            icon={<Activity className="h-5 w-5 text-[#0D9488]" />}
            action={
              <Link
                to={`/hospital/referrals?hospital_id=${selectedHospId}`}
                className="text-[15px] font-medium text-[#0D9488] hover:underline inline-flex items-center gap-1"
              >
                Open Full Triage <ArrowRight className="h-4 w-4" />
              </Link>
            }
          />

          <div className="mb-4">
            <SearchBar
              value={searchQuery}
              onChange={setSearchQuery}
              placeholder="Search patient, referral code, or speak..."
              resultCount={filteredIncoming.length}
              totalCount={incoming.length}
            />
          </div>

          {filteredIncoming.length === 0 ? (
            <EmptyState
              title={searchQuery ? 'No referrals match your search' : 'No active referrals assigned'}
              description={
                searchQuery
                  ? `No incoming referrals matched “${searchQuery}”.`
                  : `No emergency referrals are currently assigned to ${hospital?.name || 'this hospital'}.`
              }
            />
          ) : (
            <div className="divide-y divide-[#E2E8F0]">
              {filteredIncoming.map((ref) => {
                const canConfirm =
                  ref.status !== 'COMPLETED' &&
                  ref.status !== 'CANCELLED' &&
                  ref.status !== 'IN_TRANSIT' &&
                  ref.status !== 'ARRIVED';

                return (
                  <div
                    key={ref.id}
                    className="py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="space-y-1.5 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-base text-[#16324F] tabular-nums">
                          {ref.referral_code}
                        </span>
                        <StatusBadge status={ref.status} />
                        <span className="text-sm font-medium text-[#64748B] tabular-nums">
                          SpO2 {ref.spo2 ?? '—'}% • HR {ref.heart_rate ?? '—'}
                        </span>
                        <GoldenHourBadge createdAt={ref.created_at} status={ref.status} />
                      </div>
                      <p className="text-base text-[#1E293B]">
                        <strong>{ref.patient?.name || 'Patient'}</strong> — {ref.emergency_type}
                      </p>
                      <p className="text-sm text-[#64748B] line-clamp-1">{ref.symptoms}</p>
                      <SbarHandoverCard
                        referral={ref}
                        canVerifyPin={true}
                        onPinVerified={() => loadHospitalData(selectedHospId)}
                      />
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      {canConfirm && (
                        <Button
                          variant="teal"
                          size="sm"
                          loading={actionBusy === ref.id}
                          onClick={() => handleConfirmIntake(ref)}
                          leftIcon={<ShieldCheck className="h-4 w-4" />}
                        >
                          Accept
                        </Button>
                      )}
                      {ref.status !== 'COMPLETED' && ref.status !== 'CANCELLED' && (
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => setRejectTarget(ref)}
                          leftIcon={<XCircle className="h-4 w-4 text-[#DC2626]" />}
                        >
                          Reject
                        </Button>
                      )}
                      <Link
                        to={`/hospital/referrals?hospital_id=${selectedHospId}&ticket_id=${ref.id}`}
                      >
                        <Button variant="secondary" size="sm">
                          Details
                        </Button>
                      </Link>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </Card>

        <Card className="lg:col-span-5">
          <CardHeader
            title={`Incoming Ambulances (${activeEnRoute.filter((r) => r.assigned_ambulance_id).length})`}
            subtitle="Real-time GPS telemetry for ambulances en route"
            icon={<Truck className="h-5 w-5 text-[#16324F]" />}
          />

          {activeEnRoute.filter((r) => r.assigned_ambulance_id).length === 0 ? (
            <EmptyState
              title="No ambulances currently en route"
              description={
                pendingRequests.length > 0
                  ? `${pendingRequests.length} referral(s) awaiting confirmation or dispatch.`
                  : 'Assigned ambulances appear here once dispatched.'
              }
            />
          ) : (
            <div className="space-y-3">
              {activeEnRoute
                .filter((r) => r.assigned_ambulance_id)
                .map((ref) => {
                  const amb = ref.assigned_ambulance_id
                    ? ambTelemetry[ref.assigned_ambulance_id]
                    : undefined;
                  return (
                    <div
                      key={ref.id}
                      className="p-4 rounded-lg border border-[#E2E8F0] bg-[#F5F7FA] space-y-2 text-[15px]"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-[#16324F]">
                          {amb?.vehicle_number || ref.assigned_ambulance_id}
                        </span>
                        <StatusBadge status={ref.status} />
                      </div>
                      <p className="text-[#1E293B]">
                        Ticket <strong>{ref.referral_code}</strong> • {ref.patient?.name || 'Patient'}
                      </p>
                      <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-[#64748B] tabular-nums pt-2 border-t border-[#E2E8F0]">
                        <span>
                          Speed: <strong className="text-[#1E293B]">{Math.round(amb?.last_speed ?? 0)} km/h</strong>
                        </span>
                        <span>
                          Link: <strong className="text-[#0D9488]">{amb?.connection_status || 'OFFLINE'}</strong>
                        </span>
                        {amb?.last_location_at && (
                          <span>{new Date(amb.last_location_at).toLocaleTimeString()}</span>
                        )}
                      </div>
                    </div>
                  );
                })}
            </div>
          )}
        </Card>
      </div>

      {hospStats && (
        <Card>
          <CardHeader
            title="Hospital Referral Accountability & Decisions"
            subtitle="Verified count of referrals accepted, declined/rerouted, active, and completed"
            icon={<Building2 className="h-5 w-5 text-[#16324F]" />}
          />
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 tabular-nums mb-4">
            <div className="bg-[#F5F7FA] border border-[#E2E8F0] rounded-md p-3.5">
              <div className="text-sm text-[#64748B]">Accepted</div>
              <div className="text-2xl font-semibold text-[#0D9488] mt-1">
                {hospStats.accepted_count ?? 0}
              </div>
            </div>
            <div className="bg-[#F5F7FA] border border-[#E2E8F0] rounded-md p-3.5">
              <div className="text-sm text-[#64748B]">Rejected / Declined</div>
              <div className="text-2xl font-semibold text-[#DC2626] mt-1">
                {hospStats.rejected_count ?? 0}
              </div>
            </div>
            <div className="bg-[#F5F7FA] border border-[#E2E8F0] rounded-md p-3.5">
              <div className="text-sm text-[#64748B]">Completed Handovers</div>
              <div className="text-2xl font-semibold text-[#16A34A] mt-1">
                {hospStats.completed_count ?? 0}
              </div>
            </div>
            <div className="bg-[#F5F7FA] border border-[#E2E8F0] rounded-md p-3.5">
              <div className="text-sm text-[#64748B]">Currently Active</div>
              <div className="text-2xl font-semibold text-[#16324F] mt-1">
                {hospStats.active_count ?? 0}
              </div>
            </div>
          </div>

          {Array.isArray(hospStats.recent_decisions) && hospStats.recent_decisions.length > 0 && (
            <div className="space-y-2 border-t border-[#E2E8F0] pt-3">
              <div className="text-sm font-semibold text-[#1E293B]">Recent Decision Audit Log</div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 text-sm">
                {hospStats.recent_decisions.slice(0, 6).map((ev: any) => (
                  <div
                    key={ev.id}
                    className="p-3 rounded bg-[#F5F7FA] border border-[#E2E8F0] space-y-1"
                  >
                    <div className="flex items-center justify-between gap-2 font-semibold text-[#16324F]">
                      <span>{ev.event_type.replace(/_/g, ' ')}</span>
                      <span className="text-xs text-[#64748B] tabular-nums">
                        {new Date(ev.timestamp).toLocaleTimeString()}
                      </span>
                    </div>
                    <p className="text-[#1E293B] leading-snug">{ev.description}</p>
                  </div>
                ))}
              </div>
            </div>
          )}
        </Card>
      )}

      <CompletedRecordsPanel
        entityType="hospital"
        entityId={selectedHospId || user?.associated_entity_id || undefined}
        title="Hospital Completed Admissions (Day / Month / Year)"
      />

      <ConfirmDialog
        open={Boolean(rejectTarget)}
        title={`Decline Referral ${rejectTarget?.referral_code}?`}
        message="Declining this referral immediately alerts the Command Center and PHC doctor to reroute the patient to another hospital."
        confirmLabel="Decline Referral"
        tone="danger"
        loading={actionBusy !== null}
        onConfirm={handleRejectConfirmed}
        onCancel={() => setRejectTarget(null)}
      />
    </div>
  );
};
