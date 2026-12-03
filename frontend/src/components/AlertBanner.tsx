import React from 'react';
import { AlertTriangle, AlertCircle, CheckCircle2, Info } from 'lucide-react';
import { Button } from './ui/Button';

interface Props {
  type: 'error' | 'warning' | 'info' | 'success';
  title: string;
  message: string;
  actionText?: string;
  onAction?: () => void;
  secondaryActionText?: string;
  onSecondaryAction?: () => void;
}

export const AlertBanner: React.FC<Props> = ({
  type,
  title,
  message,
  actionText,
  onAction,
  secondaryActionText,
  onSecondaryAction,
}) => {
  const getStyles = () => {
    switch (type) {
      case 'error':
        return {
          box: 'bg-red-50 border-red-200 border-l-4 border-l-[#DC2626]',
          title: 'text-[#991B1B]',
          icon: <AlertTriangle className="h-5 w-5 text-[#DC2626] shrink-0 mt-0.5" />,
          btnVariant: 'danger' as const,
        };
      case 'warning':
        return {
          box: 'bg-amber-50 border-amber-200 border-l-4 border-l-[#D97706]',
          title: 'text-[#92400E]',
          icon: <AlertCircle className="h-5 w-5 text-[#D97706] shrink-0 mt-0.5" />,
          btnVariant: 'warning' as const,
        };
      case 'success':
        return {
          box: 'bg-green-50 border-green-200 border-l-4 border-l-[#16A34A]',
          title: 'text-[#166534]',
          icon: <CheckCircle2 className="h-5 w-5 text-[#16A34A] shrink-0 mt-0.5" />,
          btnVariant: 'success' as const,
        };
      default:
        return {
          box: 'bg-blue-50 border-blue-200 border-l-4 border-l-[#2563EB]',
          title: 'text-[#1E40AF]',
          icon: <Info className="h-5 w-5 text-[#2563EB] shrink-0 mt-0.5" />,
          btnVariant: 'primary' as const,
        };
    }
  };

  const style = getStyles();

  return (
    <div role="alert" className={`p-4 rounded-lg border ${style.box}`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3 flex-1 min-w-[240px]">
          {style.icon}
          <div>
            <h4 className={`font-semibold text-base ${style.title}`}>{title}</h4>
            <p className="text-[15px] text-[#1E293B] mt-1 leading-relaxed">{message}</p>
          </div>
        </div>
        {(actionText || secondaryActionText) && (
          <div className="flex items-center gap-2 shrink-0">
            {secondaryActionText && onSecondaryAction && (
              <Button variant="secondary" size="sm" onClick={onSecondaryAction}>
                {secondaryActionText}
              </Button>
            )}
            {actionText && onAction && (
              <Button variant={style.btnVariant} size="sm" onClick={onAction}>
                {actionText}
              </Button>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
