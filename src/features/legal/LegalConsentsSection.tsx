import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../../lib/api";
import { date, tr, useLanguage } from "../../i18n/index.js";

type History = { kind: string; version: string; title: string; url: string; accepted_at: string; withdrawn_at: string | null };
type Consents = { pending: unknown[]; marketing: boolean; history: History[] };

export default function LegalConsentsSection() {
  useLanguage();
  const client = useQueryClient();
  const result = useQuery({
    queryKey: ["me", "consents"],
    queryFn: ({ signal }) => api<Consents>("/me/consents", undefined, signal),
  });
  const toggle = useMutation({
    mutationFn: (marketing: boolean) => api<Consents>("/me/consents", { marketing }),
    onSuccess: (data) => client.setQueryData(["me", "consents"], data),
  });
  const data = result.data;
  return (
    <section className="panel detail-section legal-consents-section">
      <h2>{tr("legal_my_consents")}</h2>
      {!data ? (
        <p>{tr(result.isError ? "action_failed" : "loading")}</p>
      ) : (
        <>
          <label className="legal-consent">
            <input
              type="checkbox"
              checked={data.marketing}
              disabled={toggle.isPending}
              onChange={(e) => toggle.mutate(e.target.checked)}
            />
            <span>
              <a href="/legal/marketing" target="_blank" rel="noopener noreferrer">{tr("legal_marketing_title")}</a>
              {" — "}
              {tr(data.marketing ? "legal_marketing_on" : "legal_marketing_off")}
            </span>
          </label>
          {Boolean(toggle.error) && <div role="alert" className="error">{tr(toggle.error)}</div>}
          <ul className="legal-history">
            {data.history.map((h) => (
              <li key={h.kind + h.version}>
                <a href={h.url} target="_blank" rel="noopener noreferrer">{h.title}</a> ({h.version}) —{" "}
                {h.withdrawn_at
                  ? tr("legal_withdrawn_at", { date: date(h.withdrawn_at) })
                  : tr("legal_accepted_at", { date: date(h.accepted_at) })}
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
