import nodemailer from "nodemailer";
import { renderAuthMail, renderMail, renderPlatformMail, PLATFORM_NOTICE_KINDS, type PlatformNoticeKind } from "./render-mail.js";
import type { OutboxTable } from "./mail-dispatcher.js";

export type MailTransportKind = "api" | "smtp";

export function mailTransport(env = process.env): MailTransportKind {
  return env.MAIL_TRANSPORT === "smtp" ? "smtp" : "api";
}

export function smtpConfigured(env = process.env) {
  return !!(env.MAIL_SMTP_HOST && env.MAIL_SMTP_USER && env.MAIL_SMTP_PASS && env.MAIL_FROM);
}

/** Address part of MAIL_FROM ("Name <a@b>" or "a@b"); used for Message-ID. */
export function fromDomain(from: string) {
  const address = /<([^>]+)>/.exec(from)?.[1] || from;
  return address.split("@")[1]?.trim().toLowerCase() || "localhost";
}

/**
 * Port 465 is implicit TLS; anything else must upgrade with STARTTLS (requireTLS), so
 * credentials never travel in clear text. Certificates are always verified.
 */
export function createSmtpTransport(env = process.env) {
  const port = Number(env.MAIL_SMTP_PORT || 587);
  return nodemailer.createTransport({
    host: env.MAIL_SMTP_HOST,
    port,
    secure: port === 465,
    requireTLS: port !== 465,
    auth: { user: env.MAIL_SMTP_USER!, pass: env.MAIL_SMTP_PASS! },
    connectionTimeout: 15_000,
    greetingTimeout: 15_000,
    socketTimeout: 30_000,
  });
}

/**
 * Builds the SMTP message for an outbox row from the stored JSON payload. HTML is rendered
 * locally; the API template keys are not needed. The Message-ID is stable per row so a retry
 * after an ambiguous network failure is recognisable as the same message.
 */
export function buildSmtpMessage(
  table: OutboxTable,
  row: { id: number; kind: string; payload: any },
  env = process.env,
) {
  const payload = row.payload || {};
  const data = payload.data || {};
  const rendered =
    table !== "auth_mail_outbox"
      ? renderMail(row.kind === "closed" ? "closed" : "assigned", data)
      : PLATFORM_NOTICE_KINDS.includes(row.kind)
        ? renderPlatformMail(row.kind as PlatformNoticeKind, data)
        : renderAuthMail(row.kind as "password_reset" | "email_verify", data);
  const from = env.MAIL_FROM!;
  const idempotency = table === "auth_mail_outbox" ? `auth-${row.id}` : String(row.id);
  return {
    from,
    to: payload.to,
    replyTo: payload.reply_to || undefined,
    subject: payload.title || rendered.subject,
    html: rendered.html,
    text: rendered.text,
    messageId: `<ticket-mail-${idempotency}@${fromDomain(from)}>`,
  };
}

/** SMTP 5xx replies are permanent (bad recipient, rejected content): retrying cannot help. */
export function smtpFailure(error: any): { reason: string; permanent: boolean } {
  const code = Number(error?.responseCode);
  if (code >= 400 && code < 600)
    return { reason: `SMTP_${code}`, permanent: code >= 500 };
  if (error?.code === "EAUTH") return { reason: "SMTP_AUTH", permanent: false };
  return { reason: "delivery_failed", permanent: false };
}
