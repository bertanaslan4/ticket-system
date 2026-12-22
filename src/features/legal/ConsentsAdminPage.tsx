import { useQuery } from "@tanstack/react-query";
import { api } from "../../lib/api";
import QueryState from "../../components/QueryState";
import AdminHeading from "../administration/AdminHeading";
import { date, tr, useLanguage } from "../../i18n/index.js";

type Row = { user_name: string; org_name: string; email: string; title: string; version: string; accepted_at: string; withdrawn_at: string | null; ip: string | null };

export default function ConsentsAdminPage() {
  useLanguage();
  const result = useQuery({
    queryKey: ["admin", "consents"],
    queryFn: ({ signal }) => api<Row[]>("/admin/consents", undefined, signal),
  });
  return (
    <>
      <AdminHeading view="consents" />
      {result.isPending || result.isError ? (
        <QueryState result={result} />
      ) : (
        <section className="panel">
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>{tr("date")}</th>
                  <th>{tr("user")}</th>
                  <th>{tr("legal_document")}</th>
                  <th>{tr("legal_version")}</th>
                  <th>{tr("status")}</th>
                  <th>IP</th>
                </tr>
              </thead>
              <tbody>
                {(result.data || []).map((row, i) => (
                  <tr key={i}>
                    <td>{date(row.accepted_at)}</td>
                    <td>{row.user_name}<br /><small>{row.email}</small></td>
                    <td>{row.title}</td>
                    <td>{row.version}</td>
                    <td>{row.withdrawn_at ? tr("legal_withdrawn_at", { date: date(row.withdrawn_at) }) : tr("legal_status_accepted")}</td>
                    <td>{row.ip || "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </>
  );
}
