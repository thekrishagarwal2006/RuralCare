import React from 'react';
import { VoiceSearchInput, VoiceSearchInputProps } from './VoiceSearchInput';

interface BaseFieldProps {
  label?: string;
  hint?: string;
  error?: string;
  id?: string;
}

type InputProps = React.InputHTMLAttributes<HTMLInputElement> & BaseFieldProps;

export const Input: React.FC<InputProps> = ({
  label,
  hint,
  error,
  id,
  className = '',
  ...rest
}) => {
  const inputId = id || (label ? `field-${label.toLowerCase().replace(/[^a-z0-9]+/g, '-')}` : undefined);
  return (
    <div className="space-y-1.5">
      {label && (
        <label htmlFor={inputId} className="block text-[15px] font-medium text-[#1E293B]">
          {label}
          {rest.required && <span className="text-[#DC2626] ml-0.5">*</span>}
        </label>
      )}
      <input
        id={inputId}
        className={`w-full h-11 px-3.5 bg-white border rounded-md text-base text-[#1E293B] placeholder-[#64748B]/75 focus:outline-none focus:ring-2 focus:ring-[#0D9488]/30 focus:border-[#0D9488] disabled:bg-slate-50 disabled:text-[#64748B] ${
          error ? 'border-[#DC2626]' : 'border-[#E2E8F0]'
        } ${className}`}
        {...rest}
      />
      {error && <p className="text-sm text-[#DC2626] font-medium">{error}</p>}
      {!error && hint && <p className="text-sm text-[#64748B]">{hint}</p>}
    </div>
  );
};

type SelectProps = React.SelectHTMLAttributes<HTMLSelectElement> & BaseFieldProps;

export const Select: React.FC<SelectProps> = ({
  label,
  hint,
  error,
  id,
  className = '',
  children,
  ...rest
}) => {
  const selectId = id || (label ? `select-${label.toLowerCase().replace(/[^a-z0-9]+/g, '-')}` : undefined);
  return (
    <div className="space-y-1.5">
      {label && (
        <label htmlFor={selectId} className="block text-[15px] font-medium text-[#1E293B]">
          {label}
        </label>
      )}
      <select
        id={selectId}
        className={`w-full h-11 px-3.5 bg-white border rounded-md text-base text-[#1E293B] focus:outline-none focus:ring-2 focus:ring-[#0D9488]/30 focus:border-[#0D9488] ${
          error ? 'border-[#DC2626]' : 'border-[#E2E8F0]'
        } ${className}`}
        {...rest}
      >
        {children}
      </select>
      {error && <p className="text-sm text-[#DC2626] font-medium">{error}</p>}
      {!error && hint && <p className="text-sm text-[#64748B]">{hint}</p>}
    </div>
  );
};

type TextareaProps = React.TextareaHTMLAttributes<HTMLTextAreaElement> & BaseFieldProps;

export const Textarea: React.FC<TextareaProps> = ({
  label,
  hint,
  error,
  id,
  className = '',
  ...rest
}) => {
  const textareaId = id || (label ? `textarea-${label.toLowerCase().replace(/[^a-z0-9]+/g, '-')}` : undefined);
  return (
    <div className="space-y-1.5">
      {label && (
        <label htmlFor={textareaId} className="block text-[15px] font-medium text-[#1E293B]">
          {label}
          {rest.required && <span className="text-[#DC2626] ml-0.5">*</span>}
        </label>
      )}
      <textarea
        id={textareaId}
        className={`w-full px-3.5 py-2.5 bg-white border rounded-md text-base text-[#1E293B] placeholder-[#64748B]/75 focus:outline-none focus:ring-2 focus:ring-[#0D9488]/30 focus:border-[#0D9488] ${
          error ? 'border-[#DC2626]' : 'border-[#E2E8F0]'
        } ${className}`}
        {...rest}
      />
      {error && <p className="text-sm text-[#DC2626] font-medium">{error}</p>}
      {!error && hint && <p className="text-sm text-[#64748B]">{hint}</p>}
    </div>
  );
};

// Re-export VoiceSearchInput as SearchBar so all existing search bars support voice + keyboard seamlessly
export const SearchBar: React.FC<VoiceSearchInputProps> = (props) => (
  <VoiceSearchInput {...props} />
);
