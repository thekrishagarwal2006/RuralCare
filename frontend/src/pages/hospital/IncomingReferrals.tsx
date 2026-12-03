import React, { useEffect, useState, useCallback, useMemo } from 'react';
import { useSearchParams, Link } from 'react-router-dom';
import {
  Clock,
  CheckCircle2,
  ShieldCheck,
  UserCheck,
  XCircle,
  ArrowLeft,
  ClipboardList,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { useWebSocketContext } from '../../contexts/WebSocketContext';
import { hospitalApi, referralApi, reroutingApi } from '../../services/api';
import { Hospital, Referral } from '../../types';
import { matchesReferralSearch } from '../../utils/search';
import { StatusBadge } from '../../components/StatusBadge';
import {
  Button,
  Card,
  ConfirmDialog,
  DashboardSkeleton,
  EmptyState,
  ErrorState,
  SearchBar,
} from '../../components/ui';

export const IncomingReferrals: React.FC = () => {
  const { user } = useAuth();
  const { lastEvent, reconnectVersion } = useWebSocketContext();
  const [searchParams, setSearchParams] = useSearchParams();

  const queryHospId = searchParams.get('hospital_id');
  const queryTicketId = searchParams.get('ticket_id');
  const isHospitalLocked = user?.role === 'HOSPITAL_STAFF' && Boolean(user.associated_entity_id);

  const [selectedHospId, setSelectedHospId] = useState<string>(
    user?.associated_entity_id || queryHospId || ''
  );
  const [allHospitals, setAllHospitals] = useState<Hospital[]>([]);
  const [currentHospital, setCurrentHospital] = useState<Hospital | null>(null);
  const [referrals, setReferrals] = useState<Referral[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [filterTab, setFilterTab] = useState<'ALL' | 'PENDING' | 'ACTIVE' | 'COMPLETED'>('ALL');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionLoading, setActionLoading] = useState<string | null>(null);
  const [declineTarget, setDeclineTarget] = useState<Referral | null>(null);

  const fetchIncomingData = useCallback(
    async (hId?: string) => {
      try {
        setError(null);
        const hospList = await hospitalApi.getHospitals();
        setAllHospitals(hospList);

        const targetId =
          isHospitalLocked && user?.associated_entity_id
            ? user.associated_entity_id
            : hId || selectedHospId || hospList[0]?.id;

        if (!targetId) {
          setLoading(false);
          return;
        }
        if (targetId !== selectedHospId) {
          setSelectedHospId(targetId);
        }

        if (targetId !== 'all') {
          const hospObj = await hospitalApi.getHospital(targetId);
          setCurrentHospital(hospObj);
        } else {
          setCurrentHospital(null);
        }

        const data = await referralApi.getIncomingForHospital(targetId);
        setReferrals(data);
      } catch (err: any) {
        setError(err?.response?.data?.detail || 'Failed to load incoming referrals.');
      } finally {
        setLoading(false);
      }
    },
    [isHospitalLocked, user?.associated_entity_id, selectedHospId]
  );

  useEffect(() => {
    if (!isHospitalLocked && queryHospId && queryHospId !== selectedHospId) {
      setSelectedHospId(queryHospId);
    }
  }, [queryHospId, isHospitalLocked, selectedHospId]);

  useEffect(() => {
    fetchIncomingData(selectedHospId);
  }, [selectedHospId, reconnectVersion, fetchIncomingData]);

  useEffect(() => {
    if (lastEvent && lastEvent.event_type !== 'AMBULANCE_LOCATION_UPDATED') {
      fetchIncomingData(selectedHospId);
    }
  }, [lastEvent, selectedHospId, fetchIncomingData]);

  const handleConfirmHospitalIntake = async (ref: Referral) => {
    setActionLoading(ref.id);
    try {
      if (ref.status === 'REROUTING') {
        await reroutingApi.confirmHospital(ref.id);
      } else {
        await referralApi.hospitalDecision(ref.id, 'ACCEPT');
      }
      await fetchIncomingData(selectedHospId);
    } catch (e: any) {
      alert(e?.response?.data?.detail || 'Failed to confirm readiness');
    } finally {
      setActionLoading(null);
    }
  };

  const handleDeclineConfirmed = async () => {
    if (!declineTarget) return;
    setActionLoading(declineTarget.id);
    try {
      await referralApi.hospitalDecision(
        declineTarget.id,
        'REJECT',
        'ER capacity unavailable on arrival check'
      );
      setDeclineTarget(null);
      await fetchIncomingData(selectedHospId);
    } catch (e: any) {
      alert(e?.response?.data?.detail || 'Failed to decline referral');
    } finally {
      setActionLoading(null);
    }
  };

  const handleCompleteReferral = async (refId: string) => {
    setActionLoading(refId);
    try {
      await referralApi.completeReferral(refId);
      await fetchIncomingData(selectedHospId);
    } catch (e: any) {
      alert(e?.response?.data?.detail || 'Failed to complete referral');
    } finally {
      setActionLoading(null);
    }
  };

  const filteredReferrals = useMemo(() => {
    return referrals.filter((ref) => {
      if (filterTab === 'PENDING' && !['PENDING', 'HOSPITAL_ACCEPTED', 'REROUTING'].includes(ref.status)) {
        return false;
      }
      if (
        filterTab === 'ACTIVE' &&
        ![
          'ACCEPTED',
          'AMBULANCE_ASSIGNED',
          'IN_TRANSIT',
          'AT_RISK',
          'ARRIVED',
          'CONNECTION_LOST',
        ].includes(ref.status)
      ) {
        return false;
      }
      if (filterTab === 'COMPLETED' && ref.status !== 'COMPLETED') return false;
      return matchesReferralSearch(ref, searchQuery);
    });
  }, [referrals, filterTab, searchQuery]);

  if (loading) {
    return (
      <div className="max-w-6xl mx-auto px-4 sm:px-6 py-6">
        <DashboardSkeleton />
      </div>
    );
  }

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 py-6 space-y-6">
      <Link
        to="/hospital"
        className="inline-flex items-center gap-1.5 text-sm font-medium text-[#64748B] hover:text-[#16324F]"
      >
        <ArrowLeft className="h-4 w-4" /> Back to Hospital Overview
      </Link>

      {error && <ErrorState message={error} onRetry={() => fetchIncomingData(selectedHospId)} />}

      <Card padding="md" className="space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div>
            <h2 className="typo-section-title flex items-center gap-2">
              <ClipboardList className="h-5 w-5 text-[#0D9488]" />
              Incoming Referrals Queue
            </h2>
            <p className="text-base text-[#64748B] mt-0.5">
              Assigned tickets for {currentHospital?.name || 'All Network Hospitals'}.
            </p>
          </div>

          {!isHospitalLocked && (
            <select
              value={selectedHospId}
              onChange={(e) => {
                setSelectedHospId(e.target.value);
                setSearchParams({ hospital_id: e.target.value });
              }}
              className="h-11 px-3.5 bg-white border border-[#E2E8F0] rounded-lg text-[15px] font-medium text-[#1E293B]"
            >
              <option value="all">All Network Hospitals</option>
              {allHospitals.map((h) => (
                <option key={h.id} value={h.id}>
                  {h.name}
                </option>
              ))}
            </select>
          )}
        </div>

        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pt-3 border-t border-[#E2E8F0]">
          <div className="flex flex-wrap gap-2 text-sm">
            {(['ALL', 'PENDING', 'ACTIVE', 'COMPLETED'] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setFilterTab(tab)}
                className={`px-3.5 py-2 rounded-md font-medium border transition-colors ${
                  filterTab === tab
                    ? 'bg-[#16324F] text-white border-[#16324F]'
                    : 'bg-white text-[#64748B] border-[#E2E8F0] hover:text-[#1E293B]'
                }`}
              >
                {tab === 'ALL'
                  ? 'All'
                  : tab === 'PENDING'
                  ? 'Awaiting Confirmation'
                  : tab === 'ACTIVE'
                  ? 'Accepted / In Transit'
                  : 'Completed'}
              </button>
            ))}
          </div>

          <SearchBar
            value={searchQuery}
            onChange={setSearchQuery}
            placeholder="Search ticket, patient, or speak..."
            resultCount={filteredReferrals.length}
            totalCount={referrals.length}
            className="w-full lg:w-96"
          />
        </div>
      </Card>

      {filteredReferrals.length === 0 ? (
        <EmptyState
          title="No incoming referrals match this view"
          description="Try switching filter tabs, clearing search, or wait for new emergency dispatches."
          action={
            searchQuery ? (
              <Button variant="secondary" size="sm" onClick={() => setSearchQuery('')}>
                Clear Search
              </Button>
            ) : undefined
          }
        />
      ) : (
        <div className="space-y-4">
          {filteredReferrals.map((ref) => {
            const isHighlighted = queryTicketId === ref.id;
            const isCompleted = ref.status === 'COMPLETED';
            const isCancelled = ref.status === 'CANCELLED';

            return (
              <Card
                key={ref.id}
                padding="md"
                className={`space-y-4 ${
                  isHighlighted ? 'border-[#0D9488] ring-2 ring-[#0D9488]/20' : ''
                }`}
              >
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <div className="flex flex-wrap items-center gap-2.5">
                      <span className="font-semibold text-lg text-[#16324F] tabular-nums">
                        {ref.referral_code}
                      </span>
                      <StatusBadge status={ref.status} />
                      <span className="text-sm font-semibold px-2.5 py-0.5 rounded bg-red-50 text-[#DC2626] border border-red-200">
                        {ref.priority}
                      </span>
                    </div>
                    <p className="text-base font-medium text-[#1E293B] mt-1.5">
                      {ref.patient?.name || 'Patient'} ({ref.patient?.age ?? '—'} yrs,{' '}
                      {ref.patient?.gender || '—'}) —{' '}
                      <span className="text-[#64748B] font-normal">{ref.emergency_type}</span>
                    </p>
                  </div>

                  <div className="text-sm text-[#64748B] tabular-nums flex items-center gap-1.5">
                    <Clock className="h-4 w-4" />
                    {new Date(ref.created_at).toLocaleString()}
                  </div>
                </div>

                <div className="bg-[#F5F7FA] border border-[#E2E8F0] rounded-md p-4 text-base text-[#1E293B] space-y-1.5">
                  <p>
                    <strong>Symptoms:</strong> {ref.symptoms}
                  </p>
                  <p className="tabular-nums">
                    <strong>Vitals:</strong> SpO2{' '}
                    <span className="font-semibold text-[#DC2626]">{ref.spo2 ?? '—'}%</span> • HR{' '}
                    {ref.heart_rate ?? '—'} bpm • BP {ref.blood_pressure || '—'}
                  </p>
                  {ref.notes && (
                    <p className="text-sm text-[#64748B]">
                      <strong>PHC Notes:</strong> {ref.notes}
                    </p>
                  )}
                </div>

                {ref.requirements && (
                  <div className="flex flex-wrap items-center gap-2 text-sm">
                    <span className="text-[#64748B] font-medium mr-1">Required:</span>
                    {ref.requirements.requires_icu && (
                      <span className="px-2.5 py-1 rounded bg-red-50 text-[#DC2626] border border-red-200 font-medium">
                        ICU Bed
                      </span>
                    )}
                    {ref.requirements.requires_ventilator && (
                      <span className="px-2.5 py-1 rounded bg-blue-50 text-[#2563EB] border border-blue-200 font-medium">
                        Ventilator
                      </span>
                    )}
                    {ref.requirements.requires_oxygen && (
                      <span className="px-2.5 py-1 rounded bg-[#F0FDFA] text-[#0D9488] border border-[#CCFBF1] font-medium">
                        Oxygen Support
                      </span>
                    )}
                    {ref.requirements.requires_emergency_physician && (
                      <span className="px-2.5 py-1 rounded bg-slate-100 text-[#1E293B] border border-[#E2E8F0] font-medium">
                        Emergency Physician
                      </span>
                    )}
                  </div>
                )}

                <div className="pt-3 border-t border-[#E2E8F0] flex flex-wrap items-center justify-end gap-2.5">
                  {isCompleted ? (
                    <span className="inline-flex items-center gap-2 text-sm font-medium text-[#16A34A] bg-green-50 border border-green-200 px-3.5 py-2 rounded-md">
                      <CheckCircle2 className="h-4 w-4" />
                      Patient Admitted &amp; Completed
                    </span>
                  ) : isCancelled ? (
                    <span className="text-sm font-medium text-[#64748B] bg-slate-100 border border-[#E2E8F0] px-3.5 py-2 rounded-md">
                      Cancelled
                    </span>
                  ) : (
                    <>
                      <Button
                        variant="primary"
                        size="md"
                        loading={actionLoading === ref.id}
                        onClick={() => handleConfirmHospitalIntake(ref)}
                        leftIcon={<ShieldCheck className="h-4 w-4" />}
                      >
                        {ref.status === 'REROUTING'
                          ? 'Confirm Rerouted Intake'
                          : 'Confirm ER Readiness'}
                      </Button>
                      <Button
                        variant="secondary"
                        size="md"
                        disabled={actionLoading === ref.id}
                        onClick={() => setDeclineTarget(ref)}
                        leftIcon={<XCircle className="h-4 w-4 text-[#DC2626]" />}
                      >
                        Reject
                      </Button>
                      <Button
                        variant="teal"
                        size="md"
                        loading={actionLoading === ref.id}
                        onClick={() => handleCompleteReferral(ref.id)}
                        leftIcon={<UserCheck className="h-4 w-4" />}
                      >
                        Mark Admitted &amp; Complete
                      </Button>
                    </>
                  )}
                </div>
              </Card>
            );
          })}
        </div>
      )}

      <ConfirmDialog
        open={Boolean(declineTarget)}
        title={`Reject Referral ${declineTarget?.referral_code}?`}
        message="Rejecting triggers automatic rerouting to an alternative hospital with available capacity."
        confirmLabel="Reject Referral"
        tone="danger"
        loading={actionLoading !== null}
        onConfirm={handleDeclineConfirmed}
        onCancel={() => setDeclineTarget(null)}
      />
    </div>
  );
};
