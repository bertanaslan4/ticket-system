import { tr, useLanguage } from "../../i18n/index.js";

export type ConsentValues = {
  accept_terms: boolean;
  acknowledge_kvkk: boolean;
  marketing_consent: boolean;
};
export const emptyConsents: ConsentValues = {
  accept_terms: false,
  acknowledge_kvkk: false,
  marketing_consent: false,
};

const link = (kind: string, label: string) => (
  <a href={`/legal/${kind}`} target="_blank" rel="noopener noreferrer">
    {label}
  </a>
);

// Required boxes block form submission through the browser's own `required`
// check; the server repeats the check (legal_acceptance_required).
export default function LegalConsentFields({
  value,
  onChange,
}: {
  value: ConsentValues;
  onChange: (value: ConsentValues) => void;
}) {
  useLanguage();
  const set = (key: keyof ConsentValues) => (e: React.ChangeEvent<HTMLInputElement>) =>
    onChange({ ...value, [key]: e.target.checked });
  return (
    <div className="legal-consents">
      <label className="legal-consent">
        <input type="checkbox" required checked={value.accept_terms} onChange={set("accept_terms")} />
        <span>
          {link("terms", tr("legal_terms_title"))} {tr("legal_and")}{" "}
          {link("privacy", tr("legal_privacy_title"))}
          {tr("legal_accept_terms_suffix")}
        </span>
      </label>
      <label className="legal-consent">
        <input type="checkbox" required checked={value.acknowledge_kvkk} onChange={set("acknowledge_kvkk")} />
        <span>
          {link("kvkk", tr("legal_kvkk_title"))}
          {tr("legal_ack_kvkk_suffix")}
        </span>
      </label>
      <label className="legal-consent optional">
        <input type="checkbox" checked={value.marketing_consent} onChange={set("marketing_consent")} />
        <span>
          {tr("legal_marketing_prefix")}
          {link("marketing", tr("legal_marketing_title"))}
          {tr("legal_marketing_suffix")}
        </span>
      </label>
    </div>
  );
}
