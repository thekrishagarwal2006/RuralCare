import React from 'react';
import {
  FilePlus2,
  Building2,
  Truck,
  Play,
  Navigation,
  MapPin,
  CheckCircle2,
  AlertTriangle,
  RefreshCw,
  WifiOff,
  XCircle,
  Clock,
  UserCheck,
} from 'lucide-react';
import { ReferralEvent, ReferralStatus } from '../types';

interface Props {
  currentStatus: ReferralStatus | string;
  events: ReferralEvent[];
}

const LIFECYCLE_STAGES = [
  { key: 'CREATED', label: 'Referral Created', icon: FilePlus2 },
  { key: 'HOSPITAL_CONFIRMED', label: 'Hospital Confirmed', icon: Building2 },
  { key: 'AMBULANCE_ASSIGNED', label: 'Ambulance Assigned', icon: Truck },
  { key: 'JOURNEY_STARTED', label: 'Journey Started', icon: Play },
  { key: 'IN_TRANSIT', label: 'In Transit', icon: Navigation },
  { key: 'ARRIVED', label: 'Arrived', icon: MapPin },
  { key: 'COMPLETED', label: 'Completed', icon: CheckCircle2 },
];

const getStageIndex = (status: string, events: ReferralEvent[]): number => {
  const eventTypes = new Set(events.map((e) => e.event_type));
  if (status === 'COMPLETED' || eventTypes.has('REFERRAL_COMPLETED')) return 6;
  if (status === 'ARRIVED' || eventTypes.has('PATIENT_ARRIVED')) return 5;
  if (
    status === 'IN_TRANSIT' ||
    status === 'AT_RISK' ||
    status === 'REROUTING' ||
    status === 'CONNECTION_LOST'
  ) {
    return 4;
  }
  if (eventTypes.has('JOURNEY_STARTED')) return 3;
  if (status === 'AMBULANCE_ASSIGNED' || eventTypes.has('AMBULANCE_ASSIGNED')) return 2;
  if (
    status === 'HOSPITAL_ACCEPTED' ||
    status === 'ACCEPTED' ||
    eventTypes.has('REFERRAL_ACCEPTED') ||
    eventTypes.has('HOSPITAL_ACCEPTED')
  ) {
    return 1;
  }
  return 0;
};

const getEventVisual = (eventType: string) => {
  switch (eventType) {
    case 'DESTINATION_RESOURCE_RISK':
    case 'RESOURCE_DEPLETED':
      return {
        dot: 'bg-[#DC2626]',
        badge: 'bg-red-50 text-[#DC2626] border-red-200',
        label: 'Resource Risk',
        icon: AlertTriangle,
      };
    case 'REROUTE_RECOMMENDED':
      return {
        dot: 'bg-[#D97706]',
        badge: 'bg-amber-50 text-[#D97706] border-amber-200',
        label: 'Rerouting Recommended',
        icon: RefreshCw,
      };
    case 'REROUTE_ACCEPTED':
    case 'DESTINATION_CHANGED':
      return {
        dot: 'bg-[#2563EB]',
        badge: 'bg-blue-50 text-[#2563EB] border-blue-200',
        label: 'Destination Changed',
        icon: RefreshCw,
      };
    case 'CONNECTION_LOST':
      return {
        dot: 'bg-[#DC2626]',
        badge: 'bg-red-50 text-[#DC2626] border-red-200',
        label: 'GPS Connection Lost',
        icon: WifiOff,
      };
    case 'REFERRAL_CANCELLED':
      return {
        dot: 'bg-[#64748B]',
        badge: 'bg-slate-100 text-[#64748B] border-[#E2E8F0]',
        label: 'Referral Cancelled',
        icon: XCircle,
      };
    case 'REFERRAL_COMPLETED':
    case 'PATIENT_ARRIVED':
    case 'REFERRAL_ACCEPTED':
    case 'HOSPITAL_ACCEPTED':
      return {
        dot: 'bg-[#16A34A]',
        badge: 'bg-green-50 text-[#16A34A] border-green-200',
        label: eventType.replace(/_/g, ' '),
        icon: CheckCircle2,
      };
    default:
      return {
        dot: 'bg-[#0D9488]',
        badge: 'bg-[#F0FDFA] text-[#0D9488] border-[#CCFBF1]',
        label: eventType.replace(/_/g, ' '),
        icon: Clock,
      };
  }
};

export const ReferralTimeline: React.FC<Props> = ({ currentStatus, events }) => {
  const activeIdx = getStageIndex(currentStatus, events);
  const isAtRisk =
    currentStatus === 'AT_RISK' ||
    currentStatus === 'REROUTING' ||
    currentStatus === 'CONNECTION_LOST';
  const isCancelled = currentStatus === 'CANCELLED';

  return (
    <div className="space-y-5">
      <div className="bg-white border border-[#E2E8F0] rounded-lg p-5 overflow-x-auto">
        <div className="flex items-center justify-between min-w-[700px] gap-1.5">
          {LIFECYCLE_STAGES.map((stage, idx) => {
            const Icon = stage.icon;
            const done = !isCancelled && idx < activeIdx;
            const current = !isCancelled && idx === activeIdx;

            return (
              <React.Fragment key={stage.key}>
                <div className="flex flex-col items-center text-center min-w-[88px]">
                  <div
                    className={`h-9 w-9 rounded-full flex items-center justify-center border transition-colors ${
                      isCancelled
                        ? 'bg-slate-100 border-[#E2E8F0] text-[#64748B]'
                        : current && isAtRisk
                        ? 'bg-red-50 border-[#DC2626] text-[#DC2626]'
                        : current
                        ? 'bg-[#16324F] border-[#16324F] text-white'
                        : done
                        ? 'bg-[#0D9488] border-[#0D9488] text-white'
                        : 'bg-[#F5F7FA] border-[#E2E8F0] text-[#64748B]'
                    }`}
                  >
                    <Icon className="h-4 w-4" />
                  </div>
                  <span
                    className={`text-sm mt-2 leading-tight ${
                      current
                        ? 'font-semibold text-[#1E293B]'
                        : done
                        ? 'font-medium text-[#0D9488]'
                        : 'text-[#64748B]'
                    }`}
                  >
                    {stage.label}
                  </span>
                </div>
                {idx < LIFECYCLE_STAGES.length - 1 && (
                  <div
                    className={`flex-1 h-0.5 -mt-6 ${
                      !isCancelled && idx < activeIdx ? 'bg-[#0D9488]' : 'bg-[#E2E8F0]'
                    }`}
                  />
                )}
              </React.Fragment>
            );
          })}
        </div>

        {(isAtRisk || isCancelled) && (
          <div className="mt-4 pt-3 border-t border-[#E2E8F0] flex items-center gap-2 text-base">
            <AlertTriangle
              className={`h-4 w-4 ${isCancelled ? 'text-[#64748B]' : 'text-[#DC2626]'}`}
            />
            <span className="font-medium text-[#1E293B]">
              {isCancelled
                ? 'Exception: Referral cancelled before completion.'
                : `Exception State Active: ${currentStatus.replace(/_/g, ' ')}`}
            </span>
          </div>
        )}
      </div>

      <div className="bg-white border border-[#E2E8F0] rounded-lg p-5">
        <h3 className="typo-card-title mb-4">
          Chronological Referral Audit Trail ({events.length})
        </h3>
        {events.length === 0 ? (
          <p className="text-base text-[#64748B] py-4 text-center">No referral events logged yet.</p>
        ) : (
          <ol className="relative border-l border-[#E2E8F0] ml-3 space-y-5">
            {events.map((ev) => {
              const vis = getEventVisual(ev.event_type);
              const EvIcon = vis.icon;
              return (
                <li key={ev.id} className="ml-6 relative">
                  <span
                    className={`absolute -left-[30px] top-1.5 h-3 w-3 rounded-full ring-4 ring-white ${vis.dot}`}
                  />
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span
                      className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded border text-sm font-medium ${vis.badge}`}
                    >
                      <EvIcon className="h-3.5 w-3.5" />
                      {vis.label}
                    </span>
                    <span className="text-sm text-[#64748B] tabular-nums">
                      {new Date(ev.timestamp).toLocaleString()}
                    </span>
                  </div>
                  <p className="text-base text-[#1E293B] mt-1.5 leading-relaxed">{ev.description}</p>
                  <p className="text-sm text-[#64748B] mt-1 flex items-center gap-1.5">
                    <UserCheck className="h-4 w-4" />
                    <span>
                      Responsible:{' '}
                      <strong className="font-medium text-[#1E293B]">
                        {ev.actor_name || 'System Engine'}
                      </strong>
                      {ev.actor_role && ev.actor_role !== 'SYSTEM'
                        ? ` (${ev.actor_role.replace(/_/g, ' ')})`
                        : ''}
                    </span>
                  </p>
                </li>
              );
            })}
          </ol>
        )}
      </div>
    </div>
  );
};
