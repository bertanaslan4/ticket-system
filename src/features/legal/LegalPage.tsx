import { useParams, Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { api } from "../../lib/api";
import { date, tr, useLanguage } from "../../i18n/index.js";
import { isLegalKind, legalKinds, legalTexts } from "./texts";

type Doc = { kind: string; version: string; title: string; published_at: string };

export default function LegalPage() {
  useLanguage();
  const { kind } = useParams();
  const docs = useQuery({
    queryKey: ["public", "legal"],
    queryFn: ({ signal }) => api<Doc[]>("/public/legal", undefined, signal),
    staleTime: 5 * 60_000,
  });
  if (!isLegalKind(kind))
    return (
      <main className="legal-page">
        <h1>{tr("page_not_found")}</h1>
        <Link to="/login">{tr("back_to_login")}</Link>
      </main>
    );
  const text = legalTexts[kind];
  const meta = docs.data?.find((d) => d.kind === kind);
  return (
    <main className="legal-page">
      <nav className="legal-nav" aria-label={tr("legal_documents")}>
        {legalKinds.map((k) => (
          <Link key={k} to={`/legal/${k}`} aria-current={k === kind ? "page" : undefined}>
            {legalTexts[k].title}
          </Link>
        ))}
      </nav>
      <article>
        <h1>{text.title}</h1>
        {meta && (
          <p className="legal-meta">
            {tr("legal_version")}: {meta.version} · {tr("legal_published")}: {date(meta.published_at)}
          </p>
        )}
        {text.intro && <p>{text.intro}</p>}
        {text.sections.map((section, i) => (
          <section key={i}>
            {section.heading && <h2>{section.heading}</h2>}
            {section.paragraphs?.map((p, j) => <p key={j}>{p}</p>)}
            {section.items && (
              <ul>
                {section.items.map((item, j) => (
                  <li key={j}>{item}</li>
                ))}
              </ul>
            )}
          </section>
        ))}
      </article>
      <Link to="/login" className="legal-back">{tr("back_to_login")}</Link>
    </main>
  );
}
