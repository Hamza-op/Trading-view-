import React, { useEffect } from 'react';
import { AlertTriangle, X } from 'lucide-react';
import { useTradingStore } from '../store/useTradingStore';

export const ConfirmDialog: React.FC = () => {
  const confirmDialog = useTradingStore((s) => s.confirmDialog);
  const closeConfirm = useTradingStore((s) => s.closeConfirm);

  useEffect(() => {
    if (!confirmDialog) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        closeConfirm();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [confirmDialog, closeConfirm]);

  if (!confirmDialog) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-dialog-title"
      data-testid="confirm-dialog"
      className="fixed inset-0 z-[70] bg-black/65 flex items-center justify-center p-4"
      onClick={closeConfirm}
    >
      <div
        className="w-full max-w-[400px] bg-[#1E222D] border border-[#2A2E39] rounded-md shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-4 py-3 border-b border-[#2A2E39]">
          <div className="flex items-center gap-2">
            {confirmDialog.danger && <AlertTriangle className="w-4 h-4 text-[#EF5350]" />}
            <h2 id="confirm-dialog-title" className="text-sm font-semibold text-[#F0F3FA]">
              {confirmDialog.title}
            </h2>
          </div>
          <button
            type="button"
            onClick={closeConfirm}
            aria-label="Close confirmation"
            className="p-1 rounded text-[#A1A7B5] hover:text-white hover:bg-[#2A2E39]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-4 py-4 text-xs leading-relaxed text-[#D1D4DC]">
          {confirmDialog.message}
        </div>

        <div className="flex items-center justify-end gap-2 px-4 py-3 border-t border-[#2A2E39] bg-[#131722]/60">
          <button
            type="button"
            onClick={closeConfirm}
            className="px-3 py-1.5 rounded text-xs font-medium bg-[#2A2E39] hover:bg-[#363A45] text-[#D1D4DC] transition-colors"
          >
            {confirmDialog.cancelLabel || 'Cancel'}
          </button>
          <button
            type="button"
            data-testid="confirm-dialog-accept"
            onClick={() => {
              const fn = confirmDialog.onConfirm;
              closeConfirm();
              fn();
            }}
            className={`px-3 py-1.5 rounded text-xs font-semibold text-white transition-colors ${
              confirmDialog.danger
                ? 'bg-[#EF5350] hover:bg-[#D32F2F]'
                : 'bg-[#2962FF] hover:bg-[#1E53E5]'
            }`}
          >
            {confirmDialog.confirmLabel || 'Confirm'}
          </button>
        </div>
      </div>
    </div>
  );
};
