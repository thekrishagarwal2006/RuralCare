import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  FileText,
  KeyRound,
  RefreshCw,
  ShieldAlert,
  WifiOff,
} from 'lucide-react';
import type { HospitalSurgeForecast, Referral, ScoreBreakdown } from '../types';
import { api } from '../services/api';
import { flushOfflineQueue, getOfflineQueue, type OfflineQueuedAction } from '../utils/offlineQueue';

/** Live 60-minute Golden Hour survival window countdown pill. */
export const GoldenHourBadge: React.FC<{ createdAt: string; status?: string }> = ({
  createdAt,
  status,
}) => {
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    if (status === 'COMPLETED' || status === 'CANCELLED') return;
    const id = window.setInterval(() => setNowMs(Date.now()), 15000);
    return () => window.clearInterval(id);
  }, [status]);

  const createdMs = new Date(createdAt.endsWith('Z') ? createdAt : `${createdAt}Z`).getTime();
  const elapsedMin = Math.max(0, Math.floor((nowMs - createdMs) / 60000));
  const remainingMin = Math.max(0, 60 - elapsedMin);

  if (status === 'COMPLETED' || status === 'CANCELLED') {
    return null;
  }

  const isCritical = remainingMin <= 15;
  const isWatch = remainingMin > 15 && remainingMin <= 35;
  const cls = isCritical
    ? 'bg-red-50 text-red-700 border-red-200'
    : isWatch
      ? 'bg-amber-50 text-amber-800 border-amber-200'
      : 'bg-teal-50 text-teal-800 border-teal-200';

  return (
    <span
      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-semibold border ${cls}`}
      title="Golden Hour (60 min emergency transfer window from referral creation)"
    >
      <Clock className="w-3 h-3" />
      Golden Hour: {remainingMin}m left ({elapsedMin}m elapsed)
    </span>
  );
};

/** Explainable AI (XAI) 4-factor score breakdown bar for hospital candidates. */
export const XAIScoreBreakdown: React.FC<{
  breakdown?: ScoreBreakdown;
  surgeRisk?: string;
  inboundIcuCount?: number;
  projectedIcu?: number;
}> = ({ breakdown, surgeRisk, inboundIcuCount = 0, projectedIcu }) => {
  if (!breakdown) return null;

  const bars = [
    { label: 'ETA', value: breakdown.eta_score, max: 40, color: 'bg-teal-600' },
    { label: 'Capacity', value: breakdown.capacity_score, max: 35, color: 'bg-blue-600' },
    { label: 'Tier/Docs', value: breakdown.tier_specialist_score, max: 15, color: 'bg-indigo-600' },
    { label: 'Stability', value: breakdown.load_stability_score, max: 10, color: 'bg-emerald-600' },
  ];

  return (
    <div className="mt-2 pt-2 border-t border-slate-200/80 space-y-1.5">
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
        <span className="font-semibold text-slate-600 uppercase tracking-wide">
          Explainable AI Score Breakdown
        </span>
        {surgeRisk && surgeRisk !== 'NORMAL' && (
          <span
            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full font-semibold ${
              surgeRisk === 'CRITICAL'
                ? 'bg-red-100 text-red-700'
                : 'bg-amber-100 text-amber-800'
            }`}
          >
            <AlertTriangle className="w-3 h-3" />
            {surgeRisk === 'CRITICAL' ? 'ICU Surge Risk' : 'ICU Tight'} ({inboundIcuCount} inbound
            {typeof projectedIcu === 'number' ? `, ${projectedIcu} net left` : ''})
          </span>
        )}
      </div>
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
        {bars.map((b) => {
          const pct = Math.max(5, Math.min(100, Math.round((b.value / b.max) * 100)));
          return (
            <div key={b.label} className="bg-slate-50 rounded px-2 py-1 border border-slate-200/60">
              <div className="flex justify-between text-[11px] text-slate-700 font-medium mb-1">
                <span>{b.label}</span>
                <span>
                  {b.value}/{b.max}
                </span>
              </div>
              <div className="h-1.5 w-full bg-slate-200 rounded-full overflow-hidden">
                <div className={`h-full ${b.color} rounded-full`} style={{ width: `${pct}%` }} />
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};

/** Predictive ICU Surge Early-Warning Banner for Hospital ER & Command Center. */
export const SurgeForecastBanner: React.FC<{
  forecast?: HospitalSurgeForecast | null;
  title?: string;
}> = ({ forecast, title }) => {
  if (!forecast || forecast.surge_risk === 'NORMAL') return null;
  const isCrit = forecast.surge_risk === 'CRITICAL';
  return (
    <div
      className={`rounded-lg border px-4 py-3 flex items-start gap-3 ${
        isCrit
          ? 'bg-red-50 border-red-200 text-red-900'
          : 'bg-amber-50 border-amber-200 text-amber-900'
      }`}
    >
      <ShieldAlert className={`w-5 h-5 mt-0.5 shrink-0 ${isCrit ? 'text-red-600' : 'text-amber-600'}`} />
      <div className="text-sm">
        <div className="font-bold">
          {title || 'Predictive ICU Bottleneck Alert'} — {forecast.surge_risk}
        </div>
        <div className="text-xs mt-0.5 opacity-90">
          {forecast.forecast_message} (Inbound ICU: {forecast.inbound_icu_referrals}, Projected
          Remaining: {forecast.projected_icu_after_inbound})
        </div>
      </div>
    </div>
  );
};

/** Standardized SBAR Clinical Handover Brief + 4-Digit Arrival Handover PIN. */
export const SbarHandoverCard: React.FC<{
  referral: Referral;
  canVerifyPin?: boolean;
  onPinVerified?: () => void;
}> = ({ referral, canVerifyPin = false, onPinVerified }) => {
  const [open, setOpen] = useState(false);
  const [pinInput, setPinInput] = useState('');
  const [verifying, setVerifying] = useState(false);
  const [verifyMsg, setVerifyMsg] = useState<string | null>(null);

  const handleVerify = async () => {
    if (!pinInput.trim()) return;
    setVerifying(true);
    setVerifyMsg(null);
    try {
      await api.post(`/referrals/${referral.id}/verify-handover`, { pin: pinInput.trim() });
      setVerifyMsg('Handover verified & logged!');
      onPinVerified?.();
    } catch (err: unknown) {
      const detail =
        (err as { response?: { data?: { detail?: string } } })?.response?.data?.detail ||
        'Invalid handover PIN';
      setVerifyMsg(detail);
    } finally {
      setVerifying(false);
    }
  };

  const reqTags = [
    referral.requirements?.requires_icu ? 'ICU Bed' : null,
    referral.requirements?.requires_ventilator ? 'Ventilator' : null,
    referral.requirements?.requires_oxygen ? 'Oxygen' : null,
    referral.requirements?.specialist_type || null,
  ].filter(Boolean);

  return (
    <div className="mt-2 rounded-md border border-slate-200 bg-slate-50/80 p-2.5 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          className="inline-flex items-center gap-1.5 font-semibold text-teal-700 hover:text-teal-900"
        >
          <FileText className="w-3.5 h-3.5" />
          {open ? 'Hide SBAR Handover Brief' : 'View SBAR Handover Brief'}
        </button>

        <div className="flex items-center gap-2">
          {referral.handover_verified_at ? (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 font-semibold">
              <CheckCircle2 className="w-3 h-3" />
              Handover Verified
            </span>
          ) : (
            referral.handover_pin &&
            !canVerifyPin && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-slate-200 text-slate-800 font-mono font-bold">
                <KeyRound className="w-3 h-3" />
                Handover PIN: {referral.handover_pin}
              </span>
            )
          )}
        </div>
      </div>

      {open && (
        <div className="mt-2 pt-2 border-t border-slate-200 space-y-1 text-slate-700">
          <div>
            <strong>S (Situation):</strong> {referral.referral_code} — {referral.priority}{' '}
            {referral.emergency_type} ({referral.patient?.name || 'Patient'},{' '}
            {referral.patient?.age ?? '?'}y {referral.patient?.gender ?? ''})
          </div>
          <div>
            <strong>B (Background):</strong> {referral.symptoms}
            {referral.phc?.name ? ` • Origin: ${referral.phc.name}` : ''}
          </div>
          <div>
            <strong>A (Assessment):</strong> SpO2: {referral.spo2 ?? '—'}% • HR:{' '}
            {referral.heart_rate ?? '—'} bpm • BP: {referral.blood_pressure || '—'}
          </div>
          <div>
            <strong>R (Recommendation):</strong>{' '}
            {reqTags.length > 0 ? reqTags.join(', ') : 'Standard ER Triage'}
            {referral.hospital?.name ? ` → Destination: ${referral.hospital.name}` : ''}
          </div>

          {canVerifyPin && !referral.handover_verified_at && (
            <div className="pt-2 flex flex-wrap items-center gap-2">
              <input
                type="text"
                maxLength={6}
                value={pinInput}
                onChange={(e) => setPinInput(e.target.value)}
                placeholder="Enter 4-digit Handover PIN"
                className="px-2 py-1 text-xs border border-slate-300 rounded bg-white w-44"
              />
              <button
                type="button"
                disabled={verifying}
                onClick={handleVerify}
                className="px-2.5 py-1 rounded bg-teal-600 text-white font-semibold hover:bg-teal-700 disabled:opacity-50"
              >
                {verifying ? 'Verifying...' : 'Verify ER Handover'}
              </button>
              {verifyMsg && <span className="text-xs font-medium text-slate-700">{verifyMsg}</span>}
            </div>
          )}
        </div>
      )}
    </div>
  );
};

/** Global Offline-First Network & Auto-Sync Banner for rural connectivity dropouts. */
export const OfflineSyncBanner: React.FC = () => {
  const [online, setOnline] = useState(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [queue, setQueue] = useState<OfflineQueuedAction[]>(() => getOfflineQueue());
  const [syncing, setSyncing] = useState(false);

  const syncNow = async () => {
    if (!navigator.onLine || getOfflineQueue().length === 0) return;
    setSyncing(true);
    await flushOfflineQueue((endpoint, payload) => api.post(endpoint, payload));
    setQueue(getOfflineQueue());
    setSyncing(false);
  };

  useEffect(() => {
    const handleOnline = () => {
      setOnline(true);
      void syncNow();
    };
    const handleOffline = () => setOnline(false);
    const handleQueueChange = () => setQueue(getOfflineQueue());

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    window.addEventListener('ruralcare-offline-queue-changed', handleQueueChange);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('ruralcare-offline-queue-changed', handleQueueChange);
    };
  }, []);

  if (online && queue.length === 0) return null;

  return (
    <div
      className={`px-4 py-2 text-xs font-medium flex flex-wrap items-center justify-between gap-2 border-b ${
        online
          ? 'bg-teal-50 text-teal-900 border-teal-200'
          : 'bg-amber-50 text-amber-900 border-amber-200'
      }`}
    >
      <div className="flex items-center gap-2">
        <WifiOff className="w-4 h-4 shrink-0" />
        {!online ? (
          <span>
            Offline Mode Active — actions will be saved locally ({queue.length} queued) and
            auto-synced when signal returns.
          </span>
        ) : (
          <span>{queue.length} offline action(s) waiting to sync.</span>
        )}
      </div>
      {online && queue.length > 0 && (
        <button
          type="button"
          disabled={syncing}
          onClick={() => void syncNow()}
          className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-teal-700 text-white hover:bg-teal-800 disabled:opacity-50"
        >
          <RefreshCw className={`w-3 h-3 ${syncing ? 'animate-spin' : ''}`} />
          {syncing ? 'Syncing...' : 'Sync Now'}
        </button>
      )}
    </div>
  );
};
