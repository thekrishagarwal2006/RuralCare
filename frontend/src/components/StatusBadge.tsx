import React from 'react';
import {
  Clock,
  CheckCircle2,
  Truck,
  Navigation,
  AlertTriangle,
  RefreshCw,
  WifiOff,
  MapPin,
  XCircle,
} from 'lucide-react';
import { ReferralStatus } from '../types';

interface Props {
  status: ReferralStatus | string;
}

export const StatusBadge: React.FC<Props> = ({ status }) => {
  const getBadgeMeta = () => {
    switch (status) {
      case 'PENDING':
        return {
          cls: 'bg-amber-50 text-[#D97706] border-amber-200',
          icon: <Clock className="h-3.5 w-3.5 shrink-0" />,
          label: 'Pending Match',
        };
      case 'HOSPITAL_ACCEPTED':
      case 'ACCEPTED':
        return {
          cls: 'bg-blue-50 text-[#2563EB] border-blue-200',
          icon: <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />,
          label: 'Hospital Confirmed',
        };
      case 'AMBULANCE_ASSIGNED':
        return {
          cls: 'bg-teal-50 text-[#0D9488] border-teal-200',
          icon: <Truck className="h-3.5 w-3.5 shrink-0" />,
          label: 'Ambulance Assigned',
        };
      case 'IN_TRANSIT':
        return {
          cls: 'bg-[#EEF3F8] text-[#16324F] border-[#D9E3EE]',
          icon: <Navigation className="h-3.5 w-3.5 shrink-0" />,
          label: 'In Transit',
        };
      case 'AT_RISK':
        return {
          cls: 'bg-red-50 text-[#DC2626] border-red-300 font-semibold',
          icon: <AlertTriangle className="h-3.5 w-3.5 shrink-0" />,
          label: 'At Risk',
        };
      case 'REROUTING':
        return {
          cls: 'bg-amber-50 text-[#D97706] border-amber-300 font-semibold',
          icon: <RefreshCw className="h-3.5 w-3.5 shrink-0" />,
          label: 'Rerouting',
        };
      case 'CONNECTION_LOST':
        return {
          cls: 'bg-red-50 text-[#DC2626] border-red-300 font-semibold',
          icon: <WifiOff className="h-3.5 w-3.5 shrink-0" />,
          label: 'Connection Lost',
        };
      case 'ARRIVED':
        return {
          cls: 'bg-teal-50 text-[#0D9488] border-teal-300 font-semibold',
          icon: <MapPin className="h-3.5 w-3.5 shrink-0" />,
          label: 'Arrived',
        };
      case 'COMPLETED':
        return {
          cls: 'bg-green-50 text-[#16A34A] border-green-200',
          icon: <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />,
          label: 'Completed',
        };
      case 'CANCELLED':
        return {
          cls: 'bg-slate-100 text-[#64748B] border-[#E2E8F0]',
          icon: <XCircle className="h-3.5 w-3.5 shrink-0" />,
          label: 'Cancelled',
        };
      default:
        return {
          cls: 'bg-slate-100 text-[#1E293B] border-[#E2E8F0]',
          icon: <Clock className="h-3.5 w-3.5 shrink-0" />,
          label: status.replace(/_/g, ' '),
        };
    }
  };

  const { cls, icon, label } = getBadgeMeta();

  return (
    <span
      className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-sm font-medium border whitespace-nowrap ${cls}`}
    >
      {icon}
      <span>{label}</span>
    </span>
  );
};
