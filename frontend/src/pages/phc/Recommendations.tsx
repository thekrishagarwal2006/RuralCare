import React, { useEffect, useState, useCallback, useMemo } from 'react';
import { useParams, useNavigate, Link } from 'react-router-dom';
import {
  ArrowLeft,
  ArrowRight,
  MapPin,
  Clock,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  Info,
  Scale,
} from 'lucide-react';
import { referralApi } from '../../services/api';
import { XAIScoreBreakdown } from '../../components/ClinicalInsights';
import { useWebSocketContext } from '../../contexts/WebSocketContext';
import { HospitalCandidate, Referral } from '../../types';
import { matchesHospitalSearch } from '../../utils/search';
import {
  Button,
  Card,
  CardHeader,
  DashboardSkeleton,
  EmptyState,
  ErrorState,
  SearchBar,
} from '../../components/ui';

type ReadinessTier = 'RECOMMENDED' | 'SUITABLE' | 'LIMITED' | 'UNAVAILABLE';

const classifyCandidate = (cand: HospitalCandidate, index: number): ReadinessTier => {
  if (!cand.oxygen_available && (cand.icu_available === 0 || !cand.capability_match)) {
    return 'UNAVAILABLE';
  }
  if (cand.icu_available === 0 && !cand.capability_match) {
    return 'UNAVAILABLE';
  }
  if (!cand.capability_match || cand.missing_capabilities.length > 0) {
    return 'LIMITED';
  }
  return index === 0 ? 'RECOMMENDED' : 'SUITABLE';
};

const READINESS_META: Record<
  ReadinessTier,
  { label: string; badgeCls: string; icon: React.ComponentType<{ className?: string }> }
> = {
  RECOMMENDED: {
    label: 'Recommended',
    badgeCls: 'bg-green-50 text-[#16A34A] border-green-200',
    icon: CheckCircle2,
  },
  SUITABLE: {
    label: 'Suitable',
    badgeCls: 'bg-[#F0FDFA] text-[#0D9488] border-[#CCFBF1]',
    icon: CheckCircle2,
  },
  LIMITED: {
    label: 'Limited Resources',
    badgeCls: 'bg-amber-50 text-[#D97706] border-amber-200',
    icon: AlertTriangle,
  },
  UNAVAILABLE: {
    label: 'Unavailable',
    badgeCls: 'bg-red-50 text-[#DC2626] border-red-200',
    icon: XCircle,
  },
};

export const Recommendations: React.FC = () => {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { lastEvent } = useWebSocketContext();

  const [referral, setReferral] = useState<Referral | null>(null);
  const [candidates, setCandidates] = useState<HospitalCandidate[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [compareIds, setCompareIds] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);

  const fetchData = useCallback(async () => {
    if (!id) return;
    try {
      setError(null);
      const [refData, candData] = await Promise.all([
        referralApi.getReferral(id),
        referralApi.getRecommendations(id),
      ]);
      setReferral(refData);
      setCandidates(candData);
      if (candData.length >= 2) {
        setCompareIds((prev) =>
          prev.length > 0 ? prev : [candData[0].hospital_id, candData[1].hospital_id]
        );
      }
    } catch (err: any) {
      setError(err?.response?.data?.detail || 'Failed to compute hospital recommendations.');
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  useEffect(() => {
    if (lastEvent && lastEvent.event_type === 'RESOURCE_CHANGED') {
      fetchData();
    }
  }, [lastEvent, fetchData]);

  const toggleCompare = (hospId: string) => {
    setCompareIds((prev) => {
      if (prev.includes(hospId)) return prev.filter((x) => x !== hospId);
      if (prev.length >= 3) return [...prev.slice(1), hospId];
      return [...prev, hospId];
    });
  };

  const handleConfirmHospital = async (hospitalId: string) => {
    if (!id) return;
    setConfirming(hospitalId);
    try {
      await referralApi.acceptHospital(id, hospitalId);
      navigate(`/phc/track/${id}`);
    } catch (err: any) {
      alert(err?.response?.data?.detail || 'Failed to confirm hospital referral.');
    } finally {
      setConfirming(null);
    }
  };

  const filteredCandidates = useMemo(() => {
    if (!searchQuery.trim()) return candidates;
    return candidates.filter((c) => {
      if (c.hospital) {
        return matchesHospitalSearch(c.hospital, searchQuery);
      }
      return (
        c.hospital_name.toLowerCase().includes(searchQuery.trim().toLowerCase()) ||
        c.recommendation_reason.toLowerCase().includes(searchQuery.trim().toLowerCase())
      );
    });
  }, [candidates, searchQuery]);

  if (loading) {
    return (
      <div className="max-w-6xl mx-auto px-4 sm:px-6 py-6">
        <DashboardSkeleton />
      </div>
    );
  }

  const comparedCandidates = candidates.filter((c) => compareIds.includes(c.hospital_id));

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 py-6 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Link
          to="/phc"
          className="inline-flex items-center gap-1.5 text-sm font-medium text-[#64748B] hover:text-[#16324F]"
        >
          <ArrowLeft className="h-4 w-4" /> Back to PHC Dashboard
        </Link>
        <span className="text-sm text-[#64748B]">
          Live bed &amp; OSRM road travel evaluation
        </span>
      </div>

      {error && <ErrorState message={error} onRetry={fetchData} />}

      {referral && (
        <Card padding="md" className="border-l-4 border-l-[#16324F]">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-semibold px-2.5 py-0.5 rounded bg-[#EEF3F8] text-[#16324F]">
                  {referral.referral_code}
                </span>
                <span className="text-sm font-semibold px-2.5 py-0.5 rounded bg-red-50 text-[#DC2626] border border-red-200">
                  {referral.priority}
                </span>
                <span className="text-sm font-medium px-2.5 py-0.5 rounded bg-amber-50 text-[#D97706] border border-amber-200">
                  Awaiting Confirmation
                </span>
              </div>
              <h2 className="typo-section-title">
                {referral.patient?.name} ({referral.patient?.age} yrs, {referral.patient?.gender})
              </h2>
              <p className="text-base text-[#64748B]">
                {referral.emergency_type} • SpO2:{' '}
                <strong className="text-[#1E293B]">{referral.spo2 ?? '—'}%</strong> • HR:{' '}
                <strong className="text-[#1E293B]">{referral.heart_rate ?? '—'} bpm</strong> • BP:{' '}
                <strong className="text-[#1E293B]">{referral.blood_pressure || '—'}</strong>
              </p>
            </div>

            {referral.requirements && (
              <div className="flex flex-wrap gap-2 text-sm">
                {referral.requirements.requires_icu && (
                  <span className="px-2.5 py-1 rounded bg-[#F5F7FA] border border-[#E2E8F0] font-medium text-[#1E293B]">
                    ICU Required
                  </span>
                )}
                {referral.requirements.requires_ventilator && (
                  <span className="px-2.5 py-1 rounded bg-[#F5F7FA] border border-[#E2E8F0] font-medium text-[#1E293B]">
                    Ventilator
                  </span>
                )}
                {referral.requirements.requires_oxygen && (
                  <span className="px-2.5 py-1 rounded bg-[#F5F7FA] border border-[#E2E8F0] font-medium text-[#1E293B]">
                    Oxygen
                  </span>
                )}
                {referral.requirements.specialist_type && (
                  <span className="px-2.5 py-1 rounded bg-[#F0FDFA] border border-[#CCFBF1] font-medium text-[#0D9488]">
                    {referral.requirements.specialist_type}
                  </span>
                )}
              </div>
            )}
          </div>
        </Card>
      )}

      <div className="p-4 rounded-lg bg-blue-50 border border-blue-200 flex items-start gap-3 text-base text-[#1E293B]">
        <Info className="h-5 w-5 text-[#2563EB] shrink-0 mt-0.5" />
        <p className="leading-relaxed">
          <strong>Decision-Support Guidance:</strong> Suitability scores rank facilities by travel ETA, reported bed/oxygen inventory, and required capabilities. They assist clinician judgment and do not replace confirmation from the receiving ER desk.
        </p>
      </div>

      {/* Filter Candidates via Keyboard or Voice */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <h2 className="typo-section-title">
          Candidate Hospitals ({filteredCandidates.length})
        </h2>
        <SearchBar
          value={searchQuery}
          onChange={setSearchQuery}
          placeholder="Search hospitals, ICU, ventilators..."
          resultCount={filteredCandidates.length}
          totalCount={candidates.length}
          className="w-full md:w-[420px]"
        />
      </div>

      {/* Comparison Matrix */}
      {comparedCandidates.length >= 2 && (
        <Card>
          <CardHeader
            title={`Hospital Comparison (${comparedCandidates.length} selected)`}
            subtitle="Compare travel time, clinical resources, and suitability side-by-side"
            icon={<Scale className="h-5 w-5 text-[#0D9488]" />}
          />
          <div className="overflow-x-auto">
            <table className="w-full text-[15px] text-left border-collapse tabular-nums">
              <thead>
                <tr className="border-b border-[#E2E8F0] text-[#64748B]">
                  <th className="py-2.5 pr-4 font-medium">Metric</th>
                  {comparedCandidates.map((c) => (
                    <th key={c.hospital_id} className="py-2.5 px-3 font-semibold text-[#16324F]">
                      {c.hospital_name}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0]">
                <tr>
                  <td className="py-2.5 pr-4 text-[#64748B]">Distance / ETA</td>
                  {comparedCandidates.map((c) => (
                    <td key={c.hospital_id} className="py-2.5 px-3 font-medium">
                      {c.distance_km} km • ~{c.eta_minutes} min
                    </td>
                  ))}
                </tr>
                <tr>
                  <td className="py-2.5 pr-4 text-[#64748B]">ICU Beds Available</td>
                  {comparedCandidates.map((c) => (
                    <td key={c.hospital_id} className="py-2.5 px-3 font-semibold">
                      <span className={c.icu_available > 0 ? 'text-[#16A34A]' : 'text-[#DC2626]'}>
                        {c.icu_available}
                      </span>
                    </td>
                  ))}
                </tr>
                <tr>
                  <td className="py-2.5 pr-4 text-[#64748B]">Ventilators / Oxygen</td>
                  {comparedCandidates.map((c) => (
                    <td key={c.hospital_id} className="py-2.5 px-3">
                      {c.ventilators_available} vent • {c.oxygen_available ? 'O2 Ready' : 'No O2'}
                    </td>
                  ))}
                </tr>
                <tr>
                  <td className="py-2.5 pr-4 text-[#64748B]">Doctors / Specialists</td>
                  {comparedCandidates.map((c) => (
                    <td key={c.hospital_id} className="py-2.5 px-3">
                      {c.hospital?.resources?.emergency_doctors_available ?? '—'} ER •{' '}
                      {c.hospital?.resources?.specialists_available ?? '—'} Spec
                    </td>
                  ))}
                </tr>
                <tr>
                  <td className="py-2.5 pr-4 text-[#64748B]">Suitability Score</td>
                  {comparedCandidates.map((c) => (
                    <td key={c.hospital_id} className="py-2.5 px-3 font-semibold text-[#16324F]">
                      {c.score} / 100
                    </td>
                  ))}
                </tr>
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {/* Ranked Candidate Cards */}
      {filteredCandidates.length === 0 ? (
        <EmptyState
          title="No candidate hospitals match your search"
          description="Try clearing the search query or contact the Command Center."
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
          {filteredCandidates.map((cand, idx) => {
            const hospId = cand.hospital_id || cand.hospital?.id || '';
            const hospName = cand.hospital_name || cand.hospital?.name || 'Hospital';
            const tier = classifyCandidate(cand, idx);
            const meta = READINESS_META[tier];
            const TierIcon = meta.icon;
            const isCompared = compareIds.includes(hospId);
            const erDoctors = cand.hospital?.resources?.emergency_doctors_available;
            const specialists = cand.hospital?.resources?.specialists_available;

            return (
              <Card
                key={hospId}
                padding="md"
                className={tier === 'RECOMMENDED' ? 'border-[#0D9488] ring-1 ring-[#0D9488]/30' : ''}
              >
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-5">
                  <div className="space-y-2.5 flex-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`inline-flex items-center gap-1.5 px-3 py-0.5 rounded-full text-sm font-semibold border ${meta.badgeCls}`}
                      >
                        <TierIcon className="h-4 w-4" />
                        {meta.label}
                      </span>
                      <span className="text-sm font-medium px-2.5 py-0.5 rounded bg-[#F5F7FA] border border-[#E2E8F0] text-[#64748B]">
                        Awaiting Confirmation
                      </span>
                      {cand.hospital?.tier && (
                        <span className="text-sm text-[#64748B]">{cand.hospital.tier}</span>
                      )}
                    </div>

                    <h3 className="typo-card-title">{hospName}</h3>
                    <p className="text-base text-[#64748B] leading-relaxed">
                      {cand.recommendation_reason}
                    </p>

                    <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-6 gap-2.5 pt-1 text-sm tabular-nums">
                      <div className="bg-[#F5F7FA] border border-[#E2E8F0] rounded p-2.5">
                        <div className="text-[#64748B] flex items-center gap-1">
                          <MapPin className="h-3.5 w-3.5" /> Distance
                        </div>
                        <div className="font-semibold text-base text-[#1E293B] mt-0.5">
                          {cand.distance_km} km
                        </div>
                      </div>
                      <div className="bg-[#F5F7FA] border border-[#E2E8F0] rounded p-2.5">
                        <div className="text-[#64748B] flex items-center gap-1">
                          <Clock className="h-3.5 w-3.5" /> Est. ETA
                        </div>
                        <div className="font-semibold text-base text-[#1E293B] mt-0.5">
                          ~{cand.eta_minutes} min
                        </div>
                      </div>
                      <div className="bg-[#F5F7FA] border border-[#E2E8F0] rounded p-2.5">
                        <div className="text-[#64748B]">ICU Beds</div>
                        <div
                          className={`font-semibold text-base mt-0.5 ${
                            cand.icu_available > 0 ? 'text-[#16A34A]' : 'text-[#DC2626]'
                          }`}
                        >
                          {cand.icu_available} avail
                        </div>
                      </div>
                      <div className="bg-[#F5F7FA] border border-[#E2E8F0] rounded p-2.5">
                        <div className="text-[#64748B]">Ventilators</div>
                        <div
                          className={`font-semibold text-base mt-0.5 ${
                            cand.ventilators_available > 0 ? 'text-[#16A34A]' : 'text-[#D97706]'
                          }`}
                        >
                          {cand.ventilators_available} avail
                        </div>
                      </div>
                      <div className="bg-[#F5F7FA] border border-[#E2E8F0] rounded p-2.5">
                        <div className="text-[#64748B]">Oxygen</div>
                        <div
                          className={`font-semibold text-base mt-0.5 ${
                            cand.oxygen_available ? 'text-[#16A34A]' : 'text-[#DC2626]'
                          }`}
                        >
                          {cand.oxygen_available ? 'Available' : 'Depleted'}
                        </div>
                      </div>
                      <div className="bg-[#F5F7FA] border border-[#E2E8F0] rounded p-2.5">
                        <div className="text-[#64748B]">Staffing</div>
                        <div className="font-semibold text-base text-[#1E293B] mt-0.5">
                          {erDoctors ?? '—'} ER / {specialists ?? '—'} Sp
                        </div>
                      </div>
                    </div>

                    <XAIScoreBreakdown
                      breakdown={cand.score_breakdown}
                      surgeRisk={cand.surge_risk}
                      inboundIcuCount={cand.inbound_icu_count}
                      projectedIcu={cand.projected_icu_after_inbound}
                    />

                    {cand.missing_capabilities.length > 0 && (
                      <p className="text-sm font-medium text-[#D97706]">
                        Missing / Constrained: {cand.missing_capabilities.join(', ')}
                      </p>
                    )}
                  </div>

                  <div className="flex lg:flex-col items-center lg:items-end justify-between gap-3 pt-3 lg:pt-0 border-t lg:border-t-0 lg:border-l border-[#E2E8F0] lg:pl-5 min-w-[200px]">
                    <div className="lg:text-right">
                      <span className="text-sm font-medium text-[#64748B]">Suitability Index</span>
                      <div className="typo-stat text-[#16324F]">
                        {cand.score}
                        <span className="text-sm font-normal text-[#64748B]"> / 100</span>
                      </div>
                    </div>

                    <div className="flex flex-col gap-2 w-auto lg:w-full">
                      <Button
                        variant={tier === 'RECOMMENDED' ? 'teal' : 'primary'}
                        size="md"
                        loading={confirming === hospId}
                        onClick={() => handleConfirmHospital(hospId)}
                        rightIcon={<ArrowRight className="h-4 w-4" />}
                      >
                        {confirming === hospId ? 'Dispatching...' : 'Select & Dispatch'}
                      </Button>
                      <button
                        type="button"
                        onClick={() => toggleCompare(hospId)}
                        className={`text-sm font-medium py-1.5 px-3 rounded border transition-colors ${
                          isCompared
                            ? 'bg-[#EEF3F8] border-[#16324F]/40 text-[#16324F]'
                            : 'bg-white border-[#E2E8F0] text-[#64748B] hover:text-[#1E293B]'
                        }`}
                      >
                        {isCompared ? 'Included in Comparison' : '+ Compare'}
                      </button>
                    </div>
                  </div>
                </div>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
};
