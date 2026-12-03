import React from 'react';

interface CardProps {
  children: React.ReactNode;
  className?: string;
  padding?: 'none' | 'sm' | 'md' | 'lg';
}

const PAD_CLASSES = {
  none: '',
  sm: 'p-4',
  md: 'p-5',
  lg: 'p-6',
};

export const Card: React.FC<CardProps> = ({ children, className = '', padding = 'md' }) => {
  return (
    <div
      className={`bg-white border border-[#E2E8F0] rounded-lg shadow-[0_1px_2px_rgba(15,23,42,0.04)] ${PAD_CLASSES[padding]} ${className}`}
    >
      {children}
    </div>
  );
};

interface CardHeaderProps {
  title: string;
  subtitle?: string;
  icon?: React.ReactNode;
  action?: React.ReactNode;
  className?: string;
}

export const CardHeader: React.FC<CardHeaderProps> = ({
  title,
  subtitle,
  icon,
  action,
  className = '',
}) => (
  <div
    className={`flex flex-wrap items-center justify-between gap-3 pb-3.5 mb-4 border-b border-[#E2E8F0] ${className}`}
  >
    <div className="flex items-start gap-2.5 min-w-0">
      {icon && <div className="mt-1 text-[#16324F] shrink-0">{icon}</div>}
      <div className="min-w-0">
        <h2 className="typo-card-title leading-snug">{title}</h2>
        {subtitle && <p className="text-sm text-[#64748B] mt-0.5">{subtitle}</p>}
      </div>
    </div>
    {action && <div className="shrink-0">{action}</div>}
  </div>
);

interface StatCardProps {
  label: string;
  value: React.ReactNode;
  helper?: string;
  icon?: React.ReactNode;
  tone?: 'default' | 'teal' | 'success' | 'warning' | 'danger' | 'info';
  onClick?: () => void;
}

const TONE_VAL = {
  default: 'text-[#1E293B]',
  teal: 'text-[#0D9488]',
  success: 'text-[#16A34A]',
  warning: 'text-[#D97706]',
  danger: 'text-[#DC2626]',
  info: 'text-[#2563EB]',
};

export const StatCard: React.FC<StatCardProps> = ({
  label,
  value,
  helper,
  icon,
  tone = 'default',
  onClick,
}) => {
  const interactive = onClick ? 'cursor-pointer hover:border-[#16324F]/40 transition-colors' : '';
  return (
    <div
      onClick={onClick}
      className={`bg-white border border-[#E2E8F0] rounded-lg p-4 sm:p-5 shadow-[0_1px_2px_rgba(15,23,42,0.04)] ${interactive}`}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm font-medium text-[#64748B]">{label}</span>
        {icon && <span className="text-[#64748B] shrink-0">{icon}</span>}
      </div>
      <div className={`typo-stat mt-2 ${TONE_VAL[tone]}`}>{value}</div>
      {helper && <p className="text-sm text-[#64748B] mt-1.5">{helper}</p>}
    </div>
  );
};
