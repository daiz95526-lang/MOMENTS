import { useEffect } from 'react';
import { ui, useUI } from '../state/ui';
import './Toast.css';

export function Toast() {
  const toast = useUI((s) => s.toast);

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => ui.clearToast(), 2600);
    return () => window.clearTimeout(t);
  }, [toast]);

  if (!toast) return null;

  return (
    <div className="toast-host" role="status" aria-live="polite">
      <div key={toast.id} className="toast glass-strong">
        <span className="toast__dot" aria-hidden="true" />
        <span>{toast.text}</span>
      </div>
    </div>
  );
}
