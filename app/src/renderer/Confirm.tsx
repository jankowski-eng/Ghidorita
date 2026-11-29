import { useRestoreFocus, trapTab } from "./hooks";

export interface ConfirmAction { label: string; onClick: () => void; primary?: boolean }

/** Modal choice dialog (Save / Don't Save / Cancel, Delete / Cancel). Escape = onCancel; the primary action has initial focus, or Cancel with `focusCancel` (a question the user did not start: a stray Enter must not approve it). */
export function Confirm({ title, message, error, busy, actions, onCancel, focusCancel }: {
  title: string; message: string; error?: string; busy?: boolean; actions: ConfirmAction[]; onCancel: () => void; focusCancel?: boolean;
}) {
  useRestoreFocus();
  return (
    <div className="modal" role="dialog" aria-modal="true" aria-label={title} onKeyDown={(e) => { trapTab(e); if (e.key === "Escape" && !busy) { e.stopPropagation(); onCancel(); } }}>
      <div className="card">
        <div className="title">{title}</div>
        <div>{message}</div>
        {error && <div className="err" role="alert">{error}</div>}
        <div className="row">
          {actions.map((a) => <button key={a.label} autoFocus={a.primary && !focusCancel} className={a.primary ? "primary" : undefined} disabled={busy} onClick={a.onClick}>{a.label}</button>)}
          <button autoFocus={focusCancel || !actions.some((a) => a.primary)} disabled={busy} onClick={onCancel}>Cancel</button>
        </div>
      </div>
    </div>
  );
}
