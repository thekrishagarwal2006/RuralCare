import React from 'react';
import { Loader2 } from 'lucide-react';

export type ButtonVariant = 'primary' | 'teal' | 'secondary' | 'danger' | 'warning' | 'success' | 'ghost';
export type ButtonSize = 'sm' | 'md' | 'lg';

interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  leftIcon?: React.ReactNode;
  rightIcon?: React.ReactNode;
}

const VARIANT_CLASSES: Record<ButtonVariant, string> = {
  primary: 'bg-[#16324F] hover:bg-[#10253B] text-white border border-transparent focus:ring-[#16324F]',
  teal: 'bg-[#0D9488] hover:bg-[#0F766E] text-white border border-transparent focus:ring-[#0D9488]',
  secondary: 'bg-white hover:bg-[#F5F7FA] text-[#1E293B] border border-[#E2E8F0] focus:ring-[#16324F]',
  danger: 'bg-[#DC2626] hover:bg-[#B91C1C] text-white border border-transparent focus:ring-[#DC2626]',
  warning: 'bg-[#D97706] hover:bg-[#B45309] text-white border border-transparent focus:ring-[#D97706]',
  success: 'bg-[#16A34A] hover:bg-[#15803D] text-white border border-transparent focus:ring-[#16A34A]',
  ghost: 'bg-transparent hover:bg-slate-100 text-[#1E293B] border border-transparent focus:ring-[#16324F]',
};

const SIZE_CLASSES: Record<ButtonSize, string> = {
  sm: 'min-h-[38px] px-3.5 py-1.5 text-[15px] rounded-md gap-1.5',
  md: 'min-h-[44px] px-4 py-2 text-[15px] rounded-lg gap-2',
  lg: 'min-h-[48px] px-5 py-2.5 text-base rounded-lg gap-2',
};

export const Button: React.FC<ButtonProps> = ({
  variant = 'primary',
  size = 'md',
  loading = false,
  disabled,
  leftIcon,
  rightIcon,
  className = '',
  children,
  type = 'button',
  ...rest
}) => {
  return (
    <button
      type={type}
      disabled={disabled || loading}
      className={`inline-flex items-center justify-center font-medium transition-colors focus:outline-none focus:ring-2 focus:ring-offset-1 disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap ${VARIANT_CLASSES[variant]} ${SIZE_CLASSES[size]} ${className}`}
      {...rest}
    >
      {loading ? <Loader2 className="h-4 w-4 animate-spin shrink-0" /> : leftIcon}
      <span>{children}</span>
      {!loading && rightIcon}
    </button>
  );
};
