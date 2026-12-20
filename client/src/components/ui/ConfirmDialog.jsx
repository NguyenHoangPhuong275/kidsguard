import { Button } from './Button.jsx';
import { Dialog } from './Dialog.jsx';

export function ConfirmDialog({
  open,
  title,
  onClose,
  onConfirm,
  confirmLabel = 'Xác nhận',
  busyLabel = 'Đang xóa...',
  busy = false,
  confirmDisabled = false,
  error = '',
  children,
}) {
  return (
    <Dialog
      open={open}
      busy={busy}
      size="sm"
      tone="danger"
      title={title}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose} disabled={busy}>
            Hủy
          </Button>
          <Button variant="danger" onClick={onConfirm} disabled={busy || confirmDisabled}>
            {busy ? busyLabel : confirmLabel}
          </Button>
        </>
      }
    >
      <div className="kds-field">
        {error && (
          <div className="kds-banner kds-banner--error" role="alert">
            {error}
          </div>
        )}
        {children}
      </div>
    </Dialog>
  );
}
