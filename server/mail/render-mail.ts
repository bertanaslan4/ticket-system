import { readFileSync } from "node:fs";

export interface MailTemplateData {
  recipient_name: string;
  ticket_number: string;
  ticket_title: string;
  customer_name: string;
  severity: string;
  date: string;
  resolution?: string;
  ticket_url?: string;
}

const templates = {
  assigned: readFileSync(new URL("./templates/support-request-assigned.html", import.meta.url), "utf8"),
  closed: readFileSync(new URL("./templates/support-request-closed.html", import.meta.url), "utf8"),
};

function escapeHtml(value: unknown): string {
  return String(value ?? "").replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

function safeLink(value?: string): string {
  if (!value) return "";
  try {
    const url = new URL(value);
    if (!["https:", "http:"].includes(url.protocol) || url.username || url.password) return "";
    return url.href;
  } catch { return ""; }
}

/** Only pass the support company's customer-visible resolution for closed notifications. */
export function renderMail(kind: "assigned" | "closed", data: MailTemplateData) {
  if (!(kind in templates)) throw new Error("Unknown mail template");
  const heading = kind === "closed" ? "Destek isteminiz çözümlendi" : "Yeni destek istemi ataması";
  const url = safeLink(data.ticket_url);
  const fields: Record<string, string> = {};
  for (const key of ["recipient_name", "ticket_number", "ticket_title", "customer_name", "severity", "date"] as const) {
    fields[key] = escapeHtml(data[key]);
  }
  fields.heading = heading;
  fields.resolution = kind === "closed" ? escapeHtml(data.resolution).replace(/\r?\n/g, "<br>") : "";
  fields.action = url ? '<p style="margin:28px 0"><a href="' + escapeHtml(url) + '" style="display:inline-block;padding:14px 22px;background:#147bb2;color:#ffffff;text-decoration:none;border-radius:6px;font-size:16px;font-weight:bold">Destek istemini görüntüle</a></p>' : "";
  const html = templates[kind].replace(/{{([a-z_]+)}}/g, (_, key) => fields[key] ?? "");
  const text = [
    heading, "", "Sayın " + data.recipient_name + ",",
    kind === "closed" ? "Destek isteminiz ilgili destek şirketi tarafından çözümlenerek kapatılmıştır." : "Destek istemi size veya şirketinizin destek havuzuna atanmıştır.",
    "", data.ticket_number + " · " + data.date,
    "Konu: " + data.ticket_title, "Firma: " + data.customer_name, "Öncelik: " + data.severity,
    ...(kind === "closed" ? ["", "Çözüm açıklaması:", data.resolution || ""] : []),
    ...(url ? ["", "Destek istemini görüntüle: " + url] : []),
    "", "Bekatos Destek Merkezi",
  ].join("\n");
  return { subject: (heading + " · " + data.ticket_number).replace(/[\r\n]/g, " "), html, text };
}

const accountTemplate = readFileSync(new URL("./templates/account-link.html", import.meta.url), "utf8");
const ACCOUNT_COPY = {
  password_reset: {
    heading: "Şifre sıfırlama bağlantınız",
    intro: "Hesabınız için bir şifre sıfırlama isteği aldık. Yeni şifrenizi belirlemek için aşağıdaki düğmeyi kullanın.",
    button: "Şifremi sıfırla",
  },
  email_verify: {
    heading: "E-posta adresinizi doğrulayın",
    intro: "Bekatos Destek Merkezi hesabınızı kullanmaya başlamak için e-posta adresinizi doğrulayın.",
    button: "E-postamı doğrula",
  },
} as const;

/** Verification and password-reset mail. Refuses to render without a valid http(s) link. */
export function renderAuthMail(
  kind: keyof typeof ACCOUNT_COPY,
  data: { recipient_name: string; link: string; expires_in: string },
) {
  const copy = ACCOUNT_COPY[kind];
  if (!copy) throw new Error("Unknown mail template");
  const link = safeLink(data.link);
  if (!link) throw new Error("Invalid account link");
  const fields: Record<string, string> = {
    heading: copy.heading,
    intro: copy.intro,
    button: copy.button,
    recipient_name: escapeHtml(data.recipient_name),
    expires_in: escapeHtml(data.expires_in),
    link: escapeHtml(link),
  };
  const html = accountTemplate.replace(/{{([a-z_]+)}}/g, (_, key) => fields[key] ?? "");
  const text = [
    copy.heading, "", "Sayın " + data.recipient_name + ",", copy.intro, "", link, "",
    "Bu bağlantı " + data.expires_in + " boyunca geçerlidir ve yalnızca bir kez kullanılabilir.",
    "Bu isteği siz yapmadıysanız bu e-postayı dikkate almayın.", "", "Bekatos Destek Merkezi",
  ].join("\n");
  return { subject: copy.heading, html, text };
}


export type PlatformNoticeKind = "platform_signup" | "platform_join" | "demo_login";
export const PLATFORM_NOTICE_KINDS: readonly string[] = ["platform_signup", "platform_join", "demo_login"];
const PLATFORM_HEADINGS: Record<PlatformNoticeKind, string> = {
  platform_signup: "Yeni çalışma alanı kaydı",
  platform_join: "Davet koduyla yeni katılım",
  demo_login: "Demo hesabına giriş yapıldı",
};
const PLATFORM_LABELS: Record<string, string> = {
  company: "Firma",
  name: "Ad soyad",
  email: "E-posta",
  workspace: "Çalışma alanı",
  customer_company: "Müşteri firması",
  industry: "Sektör",
  plan: "Plan",
  role: "Rol",
  marketing: "Pazarlama izni",
  ip: "IP adresi",
  user_agent: "Tarayıcı",
  at: "Zaman",
};

/** Internal notice for the Bekatos team. Every value is user input, so all of it is escaped. */
export function renderPlatformMail(kind: PlatformNoticeKind, data: Record<string, unknown>) {
  const heading = PLATFORM_HEADINGS[kind];
  if (!heading) throw new Error("Unknown mail template");
  const rows = Object.keys(PLATFORM_LABELS)
    .filter((key) => data[key] !== undefined && data[key] !== null && data[key] !== "")
    .map((key) => [PLATFORM_LABELS[key], String(data[key])] as const);
  const html =
    '<!doctype html><html lang="tr"><body style="margin:0;padding:24px;background:#f5f7f8;font-family:Arial,Helvetica,sans-serif;color:#1e293b">' +
    '<div style="max-width:560px;margin:0 auto;background:#ffffff;border:1px solid #e5e9eb;border-radius:8px;padding:24px">' +
    '<h1 style="font-size:20px;margin:0 0 16px">' + escapeHtml(heading) + "</h1>" +
    '<table style="width:100%;border-collapse:collapse;font-size:14px">' +
    rows.map(([label, value]) =>
      '<tr><td style="padding:6px 12px 6px 0;color:#64748b;white-space:nowrap;vertical-align:top">' + escapeHtml(label) +
      '</td><td style="padding:6px 0">' + escapeHtml(value) + "</td></tr>").join("") +
    "</table>" +
    '<p style="margin:20px 0 0;font-size:12px;color:#64748b">Bu bildirim ticket.bekatos.com tarafından otomatik gönderildi.</p>' +
    "</div></body></html>";
  const text = [heading, "", ...rows.map(([label, value]) => label + ": " + value), "", "ticket.bekatos.com"].join("\n");
  const who = String(data.company || data.workspace || data.email || "");
  return { subject: (heading + (who ? " · " + who : "")).replace(/[\r\n]/g, " ").slice(0, 200), html, text };
}
