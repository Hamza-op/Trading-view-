import React from 'react';
import { Search, X } from 'lucide-react';

export type StudioAccent = 'blue' | 'emerald' | 'amber' | 'danger' | 'neutral';

const ICON_BADGE_TONE: Record<StudioAccent, string> = {
  blue: 'bg-[#2962FF]/15 border-[#2962FF]/35 text-[#6EA0FF]',
  emerald: 'bg-[#089981]/15 border-[#089981]/35 text-[#34D399]',
  amber: 'bg-[#F59E0B]/15 border-[#F59E0B]/35 text-[#FBBF24]',
  danger: 'bg-[#F23645]/15 border-[#F23645]/35 text-[#F87171]',
  neutral: 'bg-white/[0.06] border-white/[0.1] text-[#D5D8E0]',
};

const MODAL_SIZE_CLASS: Record<'xs' | 'sm' | 'md' | 'lg' | 'xl' | '2xl', string> = {
  xs: 'max-w-[320px]',
  sm: 'max-w-[420px]',
  md: 'max-w-[520px]',
  lg: 'max-w-[620px]',
  xl: 'max-w-[760px]',
  '2xl': 'max-w-[820px]',
};

/**
 * Single strict backdrop rule for every modal/dialog across QuantReplay Studio.
 */
export const StudioModalBackdrop: React.FC<{
  onClose: () => void;
  align?: 'bottom-sheet' | 'center' | 'top';
  zIndexClass?: string;
  children: React.ReactNode;
}> = ({ onClose, align = 'bottom-sheet', zIndexClass = 'z-50', children }) => {
  const alignCls =
    align === 'top'
      ? 'items-start justify-center pt-[10dvh] px-3 sm:px-4'
      : align === 'center'
      ? 'items-center justify-center p-3 sm:p-4'
      : 'items-end sm:items-center justify-center p-0 sm:p-4';

  return (
    <div
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className={`fixed inset-0 ${zIndexClass} bg-black/72 backdrop-blur-[4px] flex ${alignCls}`}
    >
      {children}
    </div>
  );
};

/**
 * Single strict modal shell used across Symbol Search, Indicators, Settings,
 * Drawing Settings, Go to Date, Profile, Data Manager, Shortcuts, Command Palette, and Confirm Dialog.
 */
export const StudioModal: React.FC<{
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl' | '2xl';
  sheetOnMobile?: boolean;
  ariaLabel?: string;
  ariaLabelledBy?: string;
  testId?: string;
  className?: string;
  children: React.ReactNode;
}> = ({
  size = 'lg',
  sheetOnMobile = true,
  ariaLabel,
  ariaLabelledBy,
  testId,
  className = '',
  children,
}) => (
  <div
    role="dialog"
    aria-modal="true"
    aria-label={ariaLabel}
    aria-labelledby={ariaLabelledBy}
    data-testid={testId}
    onClick={(e) => e.stopPropagation()}
    className={`studio-dialog-enter w-full ${MODAL_SIZE_CLASS[size]} max-h-[88dvh] flex flex-col bg-[#14161B] border border-white/[0.09] ${
      sheetOnMobile ? 'rounded-t-2xl sm:rounded-xl' : 'rounded-xl'
    } shadow-[0_24px_64px_rgba(0,0,0,0.75)] overflow-hidden text-[13px] text-[#E2E4EA] ${className}`}
  >
    {children}
  </div>
);

/**
 * Single strict header rule for every modal:
 * 28x28 rounded-lg icon badge + 14px semibold title + optional pill badge + right actions + uniform X close.
 */
export const StudioModalHeader: React.FC<{
  icon?: React.ReactNode;
  accent?: StudioAccent;
  title: string;
  titleId?: string;
  badge?: React.ReactNode;
  subtitle?: string;
  actions?: React.ReactNode;
  onClose: () => void;
  closeAriaLabel?: string;
}> = ({
  icon,
  accent = 'blue',
  title,
  titleId,
  badge,
  subtitle,
  actions,
  onClose,
  closeAriaLabel = 'Close dialog',
}) => (
  <div className="flex items-center justify-between gap-3 px-4 min-h-[52px] py-2.5 bg-[#191C23] border-b border-white/[0.07] shrink-0">
    <div className="flex items-center gap-2.5 min-w-0">
      {icon && (
        <div
          className={`w-7 h-7 rounded-lg border flex items-center justify-center shrink-0 ${ICON_BADGE_TONE[accent]}`}
        >
          {icon}
        </div>
      )}
      <div className="min-w-0">
        <div className="flex items-center gap-2 min-w-0">
          <h2
            id={titleId}
            className="text-[14px] font-semibold text-[#F4F5F7] tracking-[-0.01em] truncate leading-tight"
          >
            {title}
          </h2>
          {badge && (
            <span className="px-1.5 py-0.5 rounded-md bg-white/[0.05] border border-white/[0.08] text-[10.5px] font-medium text-[#8E93A2] tabular-nums shrink-0 leading-none">
              {badge}
            </span>
          )}
        </div>
        {subtitle && (
          <div className="text-[11px] text-[#8E93A2] truncate leading-tight mt-0.5">{subtitle}</div>
        )}
      </div>
    </div>

    <div className="flex items-center gap-1.5 shrink-0">
      {actions}
      <button
        type="button"
        onClick={onClose}
        aria-label={closeAriaLabel}
        className="w-7 h-7 rounded-lg flex items-center justify-center text-[#8E93A2] hover:text-[#F4F5F7] hover:bg-white/[0.08] transition-colors shrink-0"
      >
        <X className="w-4 h-4" strokeWidth={1.75} />
      </button>
    </div>
  </div>
);

/**
 * Single strict footer rule for modals with actions.
 */
export const StudioModalFooter: React.FC<{
  left?: React.ReactNode;
  right?: React.ReactNode;
  className?: string;
}> = ({ left, right, className = '' }) => (
  <div
    className={`flex items-center justify-between gap-2 px-4 py-3 bg-[#191C23] border-t border-white/[0.07] shrink-0 pb-[max(12px,env(safe-area-inset-bottom))] ${className}`}
  >
    <div className="flex items-center gap-2 min-w-0">{left}</div>
    <div className="flex items-center gap-2 shrink-0">{right}</div>
  </div>
);

/**
 * Unified Search Input bar (compact 36px height, subtle focus ring, clear button).
 */
export const StudioSearchInput: React.FC<{
  value: string;
  onChange: (next: string) => void;
  onKeyDown?: React.KeyboardEventHandler<HTMLInputElement>;
  placeholder?: string;
  autoFocus?: boolean;
  inputRef?: React.RefObject<HTMLInputElement | null>;
  testId?: string;
  clearAriaLabel?: string;
}> = ({
  value,
  onChange,
  onKeyDown,
  placeholder = 'Search...',
  autoFocus = false,
  inputRef,
  testId,
  clearAriaLabel = 'Clear search',
}) => (
  <div className="studio-input flex items-center gap-2 px-3 w-full">
    <Search className="w-4 h-4 text-[#787E8F] shrink-0" strokeWidth={1.75} />
    <input
      ref={inputRef}
      type="text"
      autoFocus={autoFocus}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      onKeyDown={onKeyDown}
      placeholder={placeholder}
      data-testid={testId}
      className="flex-1 min-w-0 bg-transparent text-[13px] text-[#F4F5F7] placeholder:text-[#787E8F] focus:outline-none"
    />
    {value && (
      <button
        type="button"
        onClick={() => onChange('')}
        aria-label={clearAriaLabel}
        className="w-5 h-5 rounded-md flex items-center justify-center text-[#8E93A2] hover:text-[#F4F5F7] hover:bg-white/[0.08] shrink-0 transition-colors"
      >
        <X className="w-3.5 h-3.5" />
      </button>
    )}
  </div>
);

/**
 * Single-row horizontal scrollable segmented pill bar (never wraps onto messy multi-line rows on mobile).
 */
export const StudioFilterPills = <T extends string>({
  options,
  value,
  onChange,
  ariaLabel,
}: {
  options: ReadonlyArray<{ id: T; label: string }>;
  value: T;
  onChange: (next: T) => void;
  ariaLabel?: string;
}) => (
  <div
    role="tablist"
    aria-label={ariaLabel}
    className="flex items-center gap-1 overflow-x-auto no-scrollbar"
  >
    {options.map((opt) => {
      const active = opt.id === value;
      return (
        <button
          key={opt.id}
          type="button"
          role="tab"
          aria-selected={active}
          onClick={() => onChange(opt.id)}
          className={`h-7 px-2.5 rounded-lg text-[12px] font-medium whitespace-nowrap shrink-0 transition-all active:scale-[0.97] ${
            active
              ? 'bg-[#2962FF] text-white shadow-[0_1px_8px_rgba(41,98,255,0.35)]'
              : 'bg-white/[0.04] text-[#9EA3B0] border border-white/[0.06] hover:text-[#F4F5F7] hover:bg-white/[0.08]'
          }`}
        >
          {opt.label}
        </button>
      );
    })}
  </div>
);

/**
 * Standardized Studio Button with strict heights, radius, and semantic colors.
 */
export const StudioButton: React.FC<
  React.ButtonHTMLAttributes<HTMLButtonElement> & {
    variant?: 'primary' | 'secondary' | 'ghost' | 'danger' | 'success';
    size?: 'sm' | 'md';
  }
> = ({ variant = 'secondary', size = 'md', className = '', ...rest }) => {
  const sizeCls = size === 'sm' ? 'h-7 px-2.5 text-[11.5px] rounded-lg' : 'h-8 px-3.5 text-[12.5px] rounded-lg';
  const variantCls =
    variant === 'primary'
      ? 'bg-[#2962FF] hover:bg-[#1E53E5] text-white font-medium shadow-[0_1px_10px_rgba(41,98,255,0.32)]'
      : variant === 'danger'
      ? 'bg-[#F23645] hover:bg-[#D92D3B] text-white font-medium'
      : variant === 'success'
      ? 'bg-[#089981]/18 hover:bg-[#089981]/28 border border-[#089981]/40 text-[#34D399] font-medium'
      : variant === 'ghost'
      ? 'bg-transparent hover:bg-white/[0.07] text-[#9EA3B0] hover:text-[#F4F5F7] font-medium'
      : 'bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.09] text-[#E2E4EA] font-medium';

  return (
    <button
      type="button"
      {...rest}
      className={`inline-flex items-center justify-center gap-1.5 whitespace-nowrap transition-all active:scale-[0.98] disabled:opacity-45 disabled:pointer-events-none ${sizeCls} ${variantCls} ${className}`}
    />
  );
};
