import React, { useMemo, useState } from 'react';
import {
  Bell,
  AlertTriangle,
  CheckCircle2,
  Truck,
  Building2,
  Navigation,
  RefreshCw,
  WifiOff,
  FilePlus2,
  Check,
  X,
} from 'lucide-react';
import { useWebSocketContext } from '../contexts/WebSocketContext';
import { WebSocketEventEnvelope } from '../types';

export interface FormattedNotification {
  key: string;
  severity: 'critical' | 'warning' | 'success' | 'info';
  title: string;
  message: string;
  timestamp: string;
  referralCode?: string;
}

export function formatWsNotification(ev: WebSocketEventEnvelope, idx: number): FormattedNotification {
  const d = ev.data || {};
  const ts = ev.timestamp || new Date().toISOString();
  const key = ev.event_id || `${ev.event_type}-${ts}-${idx}`;
  const code = d.referral_code ? ` (${d.referral_code})` : '';

  switch (ev.event_type) {
    case 'REFERRAL_CREATED':
      return {
        key,
        severity: 'info',
        title: `New Referral Request${code}`,
        message: `${d.emergency_type || 'Emergency case'} initiated at ${d.phc_name || 'PHC'}.`,
        timestamp: ts,
        referralCode: d.referral_code,
      };
    case 'HOSPITAL_ACCEPTED':
    case 'REFERRAL_ACCEPTED':
      return {
        key,
        severity: 'success',
        title: `Hospital Accepted${code}`,
        message: `${d.hospital_name || 'Receiving hospital'} confirmed intake readiness.`,
        timestamp: ts,
        referralCode: d.referral_code,
      };
    case 'AMBULANCE_ASSIGNED':
      return {
        key,
        severity: 'info',
        title: `Ambulance Assigned${code}`,
        message: `${d.vehicle_number || d.ambulance_id || 'Dispatch unit'} assigned for transfer.`,
        timestamp: ts,
        referralCode: d.referral_code,
      };
    case 'JOURNEY_STARTED':
      return {
        key,
        severity: 'info',
        title: `Journey Started${code}`,
        message: `Live GPS telemetry streaming from ambulance ${d.vehicle_number || ''}.`,
        timestamp: ts,
        referralCode: d.referral_code,
      };
    case 'RESOURCE_CHANGED':
      return {
        key,
        severity: d.icu_available === 0 || d.oxygen_available === false ? 'warning' : 'info',
        title: `Resource Update: ${d.hospital_name || d.hospital_id || 'Hospital'}`,
        message: `ICU Available: ${d.icu_available ?? '—'}, Ventilators: ${d.ventilators_available ?? '—'}, O2: ${d.oxygen_available === false ? 'Depleted' : 'Available'}.`,
        timestamp: ts,
      };
    case 'DESTINATION_RESOURCE_RISK':
      return {
        key,
        severity: 'critical',
        title: `Resource Depletion Alert${code}`,
        message:
          d.reason ||
          `Receiving hospital ${d.hospital_name || ''} is facing critical resource constraints.`,
        timestamp: ts,
        referralCode: d.referral_code,
      };
    case 'REROUTE_RECOMMENDED':
      return {
        key,
        severity: 'critical',
        title: `Rerouting Recommended${code}`,
        message: d.recommended_hospital_name
          ? `Redirect recommended to ${d.recommended_hospital_name} (ETA ~${d.recommended_hospital_eta ?? '--'} min).`
          : d.reason || 'Evaluate alternative destination hospital immediately.',
        timestamp: ts,
        referralCode: d.referral_code,
      };
    case 'REROUTE_ACCEPTED':
    case 'REROUTED_REFERRAL_INCOMING':
      return {
        key,
        severity: 'warning',
        title: `Destination Changed${code}`,
        message: `Transfer rerouted to ${d.new_hospital_name || d.hospital_name || 'alternative hospital'}.`,
        timestamp: ts,
        referralCode: d.referral_code,
      };
    case 'REROUTE_REJECTED':
      return {
        key,
        severity: 'warning',
        title: `Reroute Declined${code}`,
        message: d.reason || 'Reroute suggestion declined; evaluating next candidate.',
        timestamp: ts,
        referralCode: d.referral_code,
      };
    case 'CONNECTION_LOST':
      return {
        key,
        severity: 'critical',
        title: `GPS Connection Lost${code}`,
        message: `Telemetry signal interrupted for ${d.vehicle_number || 'active ambulance'}.`,
        timestamp: ts,
        referralCode: d.referral_code,
      };
    case 'PATIENT_ARRIVED':
      return {
        key,
        severity: 'success',
        title: `Patient Arrived${code}`,
        message: 'Ambulance reached destination emergency bay.',
        timestamp: ts,
        referralCode: d.referral_code,
      };
    case 'REFERRAL_COMPLETED':
      return {
        key,
        severity: 'success',
        title: `Referral Completed${code}`,
        message: 'Patient handover and hospital admission finalized.',
        timestamp: ts,
        referralCode: d.referral_code,
      };
    default:
      return {
        key,
        severity: 'info',
        title: ev.event_type.replace(/_/g, ' '),
        message: d.description || d.reason || 'Real-time operational update received.',
        timestamp: ts,
        referralCode: d.referral_code,
      };
  }
}

const getNotificationIcon = (eventType: string, severity: FormattedNotification['severity']) => {
  const cls =
    severity === 'critical'
      ? 'text-[#DC2626]'
      : severity === 'warning'
      ? 'text-[#D97706]'
      : severity === 'success'
      ? 'text-[#16A34A]'
      : 'text-[#2563EB]';

  switch (eventType) {
    case 'REFERRAL_CREATED':
      return <FilePlus2 className={`h-4 w-4 ${cls}`} />;
    case 'HOSPITAL_ACCEPTED':
    case 'REFERRAL_ACCEPTED':
    case 'PATIENT_ARRIVED':
    case 'REFERRAL_COMPLETED':
      return <CheckCircle2 className={`h-4 w-4 ${cls}`} />;
    case 'AMBULANCE_ASSIGNED':
      return <Truck className={`h-4 w-4 ${cls}`} />;
    case 'JOURNEY_STARTED':
      return <Navigation className={`h-4 w-4 ${cls}`} />;
    case 'RESOURCE_CHANGED':
      return <Building2 className={`h-4 w-4 ${cls}`} />;
    case 'REROUTE_RECOMMENDED':
    case 'REROUTE_ACCEPTED':
    case 'REROUTED_REFERRAL_INCOMING':
      return <RefreshCw className={`h-4 w-4 ${cls}`} />;
    case 'CONNECTION_LOST':
      return <WifiOff className={`h-4 w-4 ${cls}`} />;
    default:
      return <AlertTriangle className={`h-4 w-4 ${cls}`} />;
  }
};

export const NotificationCenter: React.FC = () => {
  const { eventsLog, clearEvents } = useWebSocketContext();
  const [open, setOpen] = useState(false);
  const [acknowledgedKeys, setAcknowledgedKeys] = useState<Set<string>>(new Set());

  const notifications = useMemo(() => {
    return eventsLog
      .filter((ev) => ev.event_type !== 'AMBULANCE_LOCATION_UPDATED' && ev.event_type !== 'PONG')
      .slice(0, 30)
      .map((ev, idx) => ({
        rawType: ev.event_type,
        item: formatWsNotification(ev, idx),
      }));
  }, [eventsLog]);

  const unacknowledgedCritical = notifications.filter(
    (n) => n.item.severity === 'critical' && !acknowledgedKeys.has(n.item.key)
  );
  const unreadCount = notifications.filter((n) => !acknowledgedKeys.has(n.item.key)).length;

  const acknowledgeKey = (key: string) => {
    setAcknowledgedKeys((prev) => new Set(prev).add(key));
  };

  const acknowledgeAll = () => {
    setAcknowledgedKeys(new Set(notifications.map((n) => n.item.key)));
  };

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-label="Open notifications"
        className="relative h-10 w-10 rounded-lg border border-[#E2E8F0] bg-white hover:bg-[#F5F7FA] flex items-center justify-center text-[#1E293B] transition-colors"
      >
        <Bell className="h-5 w-5" />
        {unreadCount > 0 && (
          <span
            className={`absolute -top-1 -right-1 min-w-[20px] h-5 px-1 rounded-full text-xs font-semibold text-white flex items-center justify-center tabular-nums ${
              unacknowledgedCritical.length > 0 ? 'bg-[#DC2626]' : 'bg-[#0D9488]'
            }`}
          >
            {unreadCount > 9 ? '9+' : unreadCount}
          </span>
        )}
      </button>

      {open && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} />
          <div className="absolute right-0 mt-2 w-80 sm:w-[400px] bg-white border border-[#E2E8F0] rounded-lg shadow-lg z-50 overflow-hidden">
            <div className="px-4 py-3 border-b border-[#E2E8F0] bg-[#F5F7FA] flex items-center justify-between">
              <div>
                <h3 className="text-[15px] font-semibold text-[#1E293B]">Operational Notifications</h3>
                <p className="text-sm text-[#64748B]">
                  {unacknowledgedCritical.length > 0
                    ? `${unacknowledgedCritical.length} critical alert(s) awaiting review`
                    : `${notifications.length} recent system events`}
                </p>
              </div>
              <div className="flex items-center gap-2.5">
                {notifications.length > 0 && (
                  <button
                    type="button"
                    onClick={acknowledgeAll}
                    className="text-sm font-medium text-[#0D9488] hover:underline"
                  >
                    Ack all
                  </button>
                )}
                {notifications.length > 0 && (
                  <button
                    type="button"
                    onClick={clearEvents}
                    className="text-sm font-medium text-[#64748B] hover:text-[#1E293B]"
                  >
                    Clear
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  aria-label="Close notifications"
                  className="text-[#64748B] hover:text-[#1E293B]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div className="max-h-96 overflow-y-auto divide-y divide-[#E2E8F0]">
              {notifications.length === 0 ? (
                <div className="py-10 px-4 text-center text-sm text-[#64748B]">
                  No operational notifications received in this session.
                </div>
              ) : (
                notifications.map(({ rawType, item }) => {
                  const isAck = acknowledgedKeys.has(item.key);
                  return (
                    <div
                      key={item.key}
                      className={`p-4 text-[15px] flex items-start gap-3 ${
                        item.severity === 'critical' && !isAck
                          ? 'bg-red-50/70'
                          : isAck
                          ? 'bg-white opacity-75'
                          : 'bg-white'
                      }`}
                    >
                      <div className="mt-1 shrink-0">{getNotificationIcon(rawType, item.severity)}</div>
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-[#1E293B] truncate">{item.title}</span>
                          <span className="text-sm text-[#64748B] tabular-nums shrink-0">
                            {new Date(item.timestamp).toLocaleTimeString()}
                          </span>
                        </div>
                        <p className="text-sm text-[#64748B] mt-1 leading-snug">{item.message}</p>
                        {!isAck && (
                          <button
                            type="button"
                            onClick={() => acknowledgeKey(item.key)}
                            className="mt-2 inline-flex items-center gap-1 text-sm font-medium text-[#16324F] hover:text-[#0D9488]"
                          >
                            <Check className="h-3.5 w-3.5" /> Acknowledge
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
};
