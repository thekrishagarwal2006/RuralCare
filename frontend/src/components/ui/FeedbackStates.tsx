import React from 'react';
import { AlertCircle, Inbox, Loader2, RefreshCw } from 'lucide-react';
import { Button } from './Button';

export const LoadingSpinner: React.FC<{ label?: string }> = ({ label = 'Loading clinical data...' }) => (
  <div className="flex flex-col items-center justify-center py-12 px-4 text-center">
    <Loader2 className="h-7 w-7 animate-spin text-[#0D9488]" />
    <p className="text-base font-medium text-[#64748B] mt-3">{label}</p>
  </div>
);

export const SkeletonBlock: React.FC<{ className?: string }> = ({ className = 'h-4 w-full' }) => (
  <div className={`bg-slate-200/70 rounded animate-pulse ${className}`} />
);

export const DashboardSkeleton: React.FC = () => (
  <div className="space-y-5">
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
      {[1, 2, 3, 4].map((k) => (
        <div key={k} className="bg-white border border-[#E2E8F0] rounded-lg p-5 space-y-3">
          <SkeletonBlock className="h-4 w-28" />
          <SkeletonBlock className="h-8 w-20" />
          <SkeletonBlock className="h-4 w-36" />
        </div>
      ))}
    </div>
    <div className="bg-white border border-[#E2E8F0] rounded-lg p-6 space-y-3">
      <SkeletonBlock className="h-5 w-52" />
      <SkeletonBlock className="h-14 w-full" />
      <SkeletonBlock className="h-14 w-full" />
      <SkeletonBlock className="h-14 w-full" />
    </div>
  </div>
);

interface EmptyStateProps {
  title: string;
  description?: string;
  icon?: React.ReactNode;
  action?: React.ReactNode;
}

export const EmptyState: React.FC<EmptyStateProps> = ({
  title,
  description,
  icon,
  action,
}) => (
  <div className="bg-white border border-[#E2E8F0] rounded-lg py-12 px-6 text-center flex flex-col items-center">
    <div className="h-12 w-12 rounded-full bg-[#F5F7FA] border border-[#E2E8F0] flex items-center justify-center text-[#64748B] mb-3.5">
      {icon || <Inbox className="h-6 w-6" />}
    </div>
    <h3 className="typo-card-title">{title}</h3>
    {description && <p className="text-base text-[#64748B] mt-1.5 max-w-lg leading-relaxed">{description}</p>}
    {action && <div className="mt-5">{action}</div>}
  </div>
);

interface ErrorStateProps {
  title?: string;
  message: string;
  onRetry?: () => void;
}

export const ErrorState: React.FC<ErrorStateProps> = ({
  title = 'Unable to load records',
  message,
  onRetry,
}) => (
  <div className="bg-red-50 border border-red-200 rounded-lg p-4 flex flex-wrap items-center justify-between gap-3">
    <div className="flex items-start gap-3">
      <AlertCircle className="h-5 w-5 text-[#DC2626] shrink-0 mt-0.5" />
      <div>
        <h4 className="text-base font-semibold text-[#1E293B]">{title}</h4>
        <p className="text-sm text-[#64748B] mt-0.5">{message}</p>
      </div>
    </div>
    {onRetry && (
      <Button variant="secondary" size="sm" onClick={onRetry} leftIcon={<RefreshCw className="h-4 w-4" />}>
        Retry
      </Button>
    )}
  </div>
);

export const Tooltip: React.FC<{ content: string; children: React.ReactNode }> = ({
  content,
  children,
}) => (
  <span className="relative group inline-flex items-center">
    {children}
    <span
      role="tooltip"
      className="pointer-events-none opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity absolute bottom-full left-1/2 -translate-x-1/2 mb-1.5 px-3 py-1.5 rounded bg-[#16324F] text-white text-sm font-medium whitespace-nowrap z-50 shadow-md"
    >
      {content}
    </span>
  </span>
);
