import React, { useEffect } from 'react';
import { AlertTriangle, HelpCircle } from 'lucide-react';
import { useTradingStore } from '../store/useTradingStore';
import {
  StudioButton,
  StudioModal,
  StudioModalBackdrop,
  StudioModalFooter,
  StudioModalHeader,
} from './ui/StudioModal';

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
    <StudioModalBackdrop onClose={closeConfirm} align="center" zIndexClass="z-[70]">
      <StudioModal
        size="sm"
        sheetOnMobile={false}
        ariaLabelledBy="confirm-dialog-title"
        testId="confirm-dialog"
      >
        <StudioModalHeader
          icon={
            confirmDialog.danger ? (
              <AlertTriangle className="w-4 h-4" strokeWidth={1.85} />
            ) : (
              <HelpCircle className="w-4 h-4" strokeWidth={1.85} />
            )
          }
          accent={confirmDialog.danger ? 'danger' : 'blue'}
          title={confirmDialog.title}
          titleId="confirm-dialog-title"
          onClose={closeConfirm}
          closeAriaLabel="Close confirmation"
        />

        <div className="px-4 py-4 text-[13px] leading-relaxed text-[#D5D8E0]">
          {confirmDialog.message}
        </div>

        <StudioModalFooter
          right={
            <>
              <StudioButton variant="secondary" onClick={closeConfirm}>
                {confirmDialog.cancelLabel || 'Cancel'}
              </StudioButton>
              <StudioButton
                variant={confirmDialog.danger ? 'danger' : 'primary'}
                data-testid="confirm-dialog-accept"
                onClick={() => {
                  const fn = confirmDialog.onConfirm;
                  closeConfirm();
                  fn();
                }}
              >
                {confirmDialog.confirmLabel || 'Confirm'}
              </StudioButton>
            </>
          }
        />
      </StudioModal>
    </StudioModalBackdrop>
  );
};
