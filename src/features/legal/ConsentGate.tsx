import { useState } from "react";
import { useAuth } from "../auth/AuthProvider";
import { api } from "../../lib/api";
import { tr, useLanguage } from "../../i18n/index.js";
import type { LegalDocument } from "../../lib/types";

// Shown over the app when a required document has a version the user has not
// accepted yet (accounts created by an admin, or a newly published version).
// It cannot be dismissed; signing out is the only other way out.
export default function ConsentGate({ pending }: { pending: LegalDocument[] }) {
  useLanguage();
  const { refresh, logout } = useAuth() as any;
  const [checked, setChecked] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const allChecked = pending.every((d) => checked[d.kind]);
  async function accept() {
    setBusy(true);
    setError(null);
    try {
      await api("/me/consents", { accept: pending.map((d) => d.kind) });
      await refresh();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="consent-gate" role="dialog" aria-modal="true" aria-labelledby="consent-gate-title">
      <div className="consent-gate-card panel">
        <h2 id="consent-gate-title">{tr("legal_gate_title")}</h2>
        <p>{tr("legal_gate_description")}</p>
        {pending.map((doc) => (
          <label key={doc.kind} className="legal-consent">
            <input
              type="checkbox"
              checked={!!checked[doc.kind]}
              onChange={(e) => setChecked({ ...checked, [doc.kind]: e.target.checked })}
            />
            <span>
              <a href={doc.url} target="_blank" rel="noopener noreferrer">{doc.title}</a>{" "}
              ({doc.version}) {tr(doc.kind === "kvkk" ? "legal_gate_read" : "legal_gate_accept")}
            </span>
          </label>
        ))}
        {Boolean(error) && <div role="alert" className="error">{tr(error)}</div>}
        <div className="consent-gate-actions">
          {logout && (
            <button type="button" onClick={() => logout()} disabled={busy}>{tr("sign_out")}</button>
          )}
          <button type="button" className="primary" disabled={!allChecked || busy} onClick={accept}>
            {tr(busy ? "saving" : "legal_gate_continue")}
          </button>
        </div>
      </div>
    </div>
  );
}
