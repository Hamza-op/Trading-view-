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
        e.stopPropagation();
        closeConfirm();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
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
        className="w-full max-w-[400px] bg-[#1E1E1E] border border-[#2E2E2E] rounded-md shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-4 py-3 border-b border-[#2E2E2E]">
          <div className="flex items-center gap-2">
            {confirmDialog.danger && <AlertTriangle className="w-4 h-4 text-[#F23645]" />}
            <h2 id="confirm-dialog-title" className="text-sm font-semibold text-[#F2F2F2]">
              {confirmDialog.title}
            </h2>
          </div>
          <button
            type="button"
            onClick={closeConfirm}
            aria-label="Close confirmation"
            className="p-1 rounded text-[#9598A1] hover:text-white hover:bg-[#2E2E2E]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-4 py-4 text-xs leading-relaxed text-[#DBDBDB]">
          {confirmDialog.message}
        </div>

        <div className="flex items-center justify-end gap-2 px-4 py-3 border-t border-[#2E2E2E] bg-[#0F0F0F]/60">
          <button
            type="button"
            onClick={closeConfirm}
            className="px-3 py-1.5 rounded text-xs font-medium bg-[#2E2E2E] hover:bg-[#3D3D3D] text-[#DBDBDB] transition-colors"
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
                ? 'bg-[#F23645] hover:bg-[#D32F2F]'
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
