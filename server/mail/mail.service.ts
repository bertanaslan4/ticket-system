import { Injectable, OnModuleInit, OnModuleDestroy } from "@nestjs/common";
import { DatabaseService } from "../database/database.service.js";
import { createHmac, randomUUID } from "node:crypto";
import {
  cloudTasksConfig,
  createDispatcher,
  isOutboxJob,
  MAX_ATTEMPTS,
  OUTBOX_TABLES,
  retryDelaySeconds,
  type MailDispatcher,
  type OutboxJob,
  type OutboxTable,
  type ProcessResult,
} from "./mail-dispatcher.js";
import {
  buildSmtpMessage,
  createSmtpTransport,
  mailTransport,
  smtpConfigured,
  smtpFailure,
} from "./smtp-transport.js";
import { PLATFORM_NOTICE_KINDS, type PlatformNoticeKind } from "./render-mail.js";

export function buildMailPayload(
  kind: string,
  recipient: any,
  ticket: any,
  resolution = "",
) {
  const closed = kind === "closed";
  const origin = process.env.MAIL_APP_URL || "";
  return {
    title: `${closed ? "Destek isteminiz çözümlendi" : "Destek istemi ataması"} · TK-${String(ticket.id).padStart(4, "0")}`,
    template: closed
      ? process.env.MAIL_TEMPLATE_CLOSED
      : process.env.MAIL_TEMPLATE_ASSIGNED,
    source: process.env.MAIL_API_SOURCE || "bekatos",
    lang: "tr",
    reply_to: process.env.MAIL_API_REPLY_TO || "destek@bekatos.com",
    to: [recipient.email],
    data: {
      notification_type: kind,
      recipient_name: recipient.name,
      ticket_id: ticket.id,
      ticket_number: `TK-${String(ticket.id).padStart(4, "0")}`,
      ticket_title: ticket.title,
      program: ticket.program,
      customer_name: ticket.customer_name || "",
      severity: ticket.severity,
      resolution: closed ? resolution : "",
      ticket_url: origin
        ? `${origin.replace(/\/$/, "")}/tickets/${ticket.id}`
        : "",
      date: new Intl.DateTimeFormat("tr-TR", {
        timeZone: "Europe/Istanbul",
        day: "2-digit",
        month: "2-digit",
        year: "numeric",
      }).format(new Date()),
    },
  };
}
@Injectable()
export class MailService implements OnModuleInit, OnModuleDestroy {
  private dispatcherInstance: MailDispatcher | undefined;
  private lastRecovery = 0;
  constructor(private readonly db: DatabaseService) {}
  private smtpInstance: { sendMail(message: any): Promise<any>; close?(): void } | undefined;
  enabled() {
    if (process.env.MAIL_ENABLED !== "true") return false;
    // smtp: HTML is rendered locally, so only the SMTP account is required.
    if (mailTransport() === "smtp") return smtpConfigured();
    return (
      !!process.env.MAIL_API_URL &&
      !!process.env.MAIL_API_SECRET &&
      !!process.env.MAIL_TEMPLATE_CLOSED &&
      !!process.env.MAIL_TEMPLATE_ASSIGNED
    );
  }
  get smtp() {
    this.smtpInstance ??= createSmtpTransport();
    return this.smtpInstance;
  }
  /** Tests swap the SMTP transport for a recorder. */
  setSmtpTransport(transport: { sendMail(message: any): Promise<any> }) {
    this.smtpInstance = transport;
  }
  get dispatcher(): MailDispatcher {
    this.dispatcherInstance ??= createDispatcher((job) => this.processOne(job));
    return this.dispatcherInstance;
  }
  /** Tests and tools can swap the delivery path (e.g. to record dispatches). */
  setDispatcher(dispatcher: MailDispatcher) {
    this.dispatcherInstance?.close?.();
    this.dispatcherInstance = dispatcher;
  }
  onModuleInit() {
    // Fail fast on a half-configured Cloud Tasks setup instead of silently queueing mail forever.
    if (process.env.MAIL_DISPATCH === "cloud-tasks") cloudTasksConfig();
    if (process.env.MAIL_ENABLED === "true" && !this.enabled())
      console.warn(
        `MAIL_ENABLED=true but the ${mailTransport()} transport is not fully configured; mail stays queued.`,
      );
    // Rows committed while the previous instance was going down are handed off on start-up.
    if (this.enabled()) this.recover().catch(() => console.error("Mail recovery failed"));
  }
  async onModuleDestroy() {
    this.dispatcherInstance?.close?.();
    this.smtpInstance?.close?.();
  }
  authTemplate(kind: string) {
    if (PLATFORM_NOTICE_KINDS.includes(kind)) return process.env.MAIL_TEMPLATE_PLATFORM_NOTICE;
    return kind === "password_reset"
      ? process.env.MAIL_TEMPLATE_PASSWORD_RESET
      : process.env.MAIL_TEMPLATE_VERIFY_EMAIL;
  }
  /**
   * Hands the row to the dispatcher once the surrounding transaction has committed.
   * Without a transaction hook (plain connection) the insert is already durable.
   */
  private scheduleDispatch(tx: any, job: OutboxJob) {
    const run = () =>
      this.dispatch(job).catch((error: any) =>
        console.error(
          `Mail dispatch failed for ${job.table}#${job.id}: ${error?.message || error}`,
        ),
      );
    if (typeof tx?.afterCommit === "function") tx.afterCommit(run);
    else setImmediate(run);
  }
  async dispatch(job: OutboxJob) {
    if (!this.enabled()) return;
    await this.dispatcher.dispatch(job);
    await this.db.query(
      `UPDATE ${job.table} SET dispatched_at=coalesce(dispatched_at,now()) WHERE id=$1`,
      [job.id],
    );
    this.maybeRecover();
  }
  private maybeRecover() {
    if (Date.now() - this.lastRecovery < 60_000) return;
    this.recover().catch(() => console.error("Mail recovery failed"));
  }
  /**
   * Event-driven safety net, run on start-up and at most once a minute when new mail is
   * dispatched: rows that committed but were never handed off (process died, queue API error)
   * get dispatched again. Dispatch is idempotent per row, so overlap is harmless. Rows older
   * than a day are left alone: their links have expired and the news is stale.
   */
  async recover() {
    this.lastRecovery = Date.now();
    if (!this.enabled()) return 0;
    let count = 0;
    for (const table of OUTBOX_TABLES) {
      const { rows } = await this.db.query(
        `SELECT id FROM ${table} WHERE status='pending' AND dispatched_at IS NULL
           AND created_at > now()-interval '24 hours' AND created_at < now()-interval '30 seconds'
         ORDER BY id LIMIT 100`,
      );
      for (const row of rows) {
        await this.dispatch({ table, id: row.id });
        count++;
      }
    }
    return count;
  }
  /**
   * Queues a verification / password-reset email. The raw link is only kept until the
   * mail is delivered; the token itself is stored hashed in auth_tokens.
   */
  /**
   * Mail that must never leave the system: placeholder domains, and every account of a
   * demo tenant (its password is public, so anyone could otherwise send mail through it).
   * Such rows are stored as skipped with last_error 'demo_address'.
   */
  private async suppressed(tx: any, user: { id: number; email: string }) {
    if (/@[^@]+\.(?:demo|local|test|invalid|example)$/i.test(user.email)) return true;
    const row = (
      await tx.query(
        "SELECT t.is_demo FROM users u JOIN tenants t ON t.id=u.tenant_id WHERE u.id=$1",
        [user.id],
      )
    ).rows[0];
    return Boolean(row?.is_demo);
  }
  async enqueueAuthMail(
    tx: any,
    user: { id: number; name: string; email: string },
    kind: "password_reset" | "email_verify",
    link: string,
  ) {
    const demo = await this.suppressed(tx, user);
    const resetting = kind === "password_reset";
    const payload = {
      title: resetting
        ? "Şifre sıfırlama bağlantınız"
        : "E-posta adresinizi doğrulayın",
      source: process.env.MAIL_API_SOURCE || "bekatos",
      lang: "tr",
      reply_to: process.env.MAIL_API_REPLY_TO || "destek@bekatos.com",
      to: [user.email],
      data: {
        notification_type: kind,
        recipient_name: user.name,
        link,
        expires_in: resetting ? "1 saat" : "24 saat",
      },
    };
    const { rows } = await tx.query(
      "INSERT INTO auth_mail_outbox(user_id,kind,payload,status,last_error) VALUES($1,$2,$3,$4,$5) RETURNING id",
      [
        user.id,
        kind,
        JSON.stringify(payload),
        demo ? "skipped" : "pending",
        demo ? "demo_address" : null,
      ],
    );
    if (!demo) this.scheduleDispatch(tx, { table: "auth_mail_outbox", id: rows[0].id });
  }
  /**
   * Tells the Bekatos team that someone started using the product (new workspace, invite join,
   * demo login). Written in the caller's transaction, so a failed signup leaves no notice, and
   * delivered through the same outbox → dispatcher path as account mail.
   */
  async enqueuePlatformNotice(
    tx: any,
    user: { id: number; email: string },
    kind: PlatformNoticeKind,
    data: Record<string, unknown>,
  ) {
    const to = platformNoticeRecipients();
    if (!to.length) return;
    // Placeholder and test addresses are noise for the team.
    if (/@[^@]+\.(?:demo|local|test|invalid|example)$/i.test(user.email)) return;
    if (kind === "demo_login") {
      // A demo visitor often signs in several times in a row: one notice per quarter hour.
      const recent = await tx.query(
        "SELECT 1 FROM auth_mail_outbox WHERE user_id=$1 AND kind='demo_login' AND created_at > now() - interval '15 minutes' LIMIT 1",
        [user.id],
      );
      if (recent.rows.length) return;
    }
    const payload = {
      source: process.env.MAIL_API_SOURCE || "bekatos",
      lang: "tr",
      to,
      data: { notification_type: kind, ...data, at: new Date().toLocaleString("tr-TR", { timeZone: "Europe/Istanbul" }) },
    };
    const { rows } = await tx.query(
      "INSERT INTO auth_mail_outbox(user_id,kind,payload,status) VALUES($1,$2,$3,'pending') RETURNING id",
      [user.id, kind, JSON.stringify(payload)],
    );
    this.scheduleDispatch(tx, { table: "auth_mail_outbox", id: rows[0].id });
  }
  async enqueue(
    tx: any,
    eventId: number,
    kind: string,
    ticket: any,
    recipients: any[],
    resolution = "",
  ) {
    const customer = (
      await tx.query("SELECT c.name FROM tickets t JOIN organizations c ON c.id=t.customer_id WHERE t.id=$1", [ticket.id])
    ).rows[0];
    const mailTicket = { ...ticket, customer_name: customer?.name || ticket.customer_name || "" };
    for (const r of recipients) {
      const demo = await this.suppressed(tx, r);
      const payload = buildMailPayload(kind, r, mailTicket, resolution);
      const { rows } = await tx.query(
        "INSERT INTO mail_outbox(event_id,user_id,kind,payload,status,last_error) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(event_id,user_id,kind) DO NOTHING RETURNING id",
        [
          eventId,
          r.id,
          kind,
          JSON.stringify(payload),
          demo ? "skipped" : "pending",
          demo ? "demo_address" : null,
        ],
      );
      // ON CONFLICT returns no row: the notification was already queued earlier.
      if (rows[0] && !demo) this.scheduleDispatch(tx, { table: "mail_outbox", id: rows[0].id });
    }
    await this.enqueuePush(
      tx,
      eventId,
      kind === "closed" ? "closed" : "assigned",
      mailTicket,
      recipients,
      resolution || mailTicket.title,
    );
  }
  async enqueuePush(
    tx: any,
    eventId: number | null,
    kind: "assigned" | "comment" | "resolved" | "closed",
    ticket: any,
    recipients: any[],
    summary = "",
  ) {
    const tenantId = ticket.tenant_id || 1;
    const ticketNum = `TK-${String(ticket.id).padStart(4, "0")}`;
    const title =
      kind === "closed"
        ? `Destek istemi çözümlendi · ${ticketNum}`
        : kind === "comment"
          ? `Yeni yorum · ${ticketNum}`
          : kind === "resolved"
            ? `Çözüm incelemesi · ${ticketNum}`
            : `Yeni destek istemi ataması · ${ticketNum}`;
    const body = `${ticket.title}${summary && summary !== ticket.title ? " — " + summary.slice(0, 120) : ""}`;
    const data = {
      ticketId: ticket.id,
      ticketNumber: ticketNum,
      kind,
      deepLink: `bekatos://tickets/${ticket.id}`,
    };
    const seen = new Set<number>();
    for (const r of recipients) {
      if (!r?.id || seen.has(r.id)) continue;
      seen.add(r.id);
      await tx.query(
        `INSERT INTO push_outbox(tenant_id, user_id, ticket_id, event_id, kind, title, body, data, status)
         VALUES($1, $2, $3, $4, $5, $6, $7, $8, 'pending')`,
        [
          tenantId,
          r.id,
          ticket.id,
          eventId,
          kind,
          title,
          body,
          JSON.stringify(data),
        ],
      );
    }
  }
  async send(payload: any, id: number | string) {
    const url = new URL(process.env.MAIL_API_URL!);
    if (url.protocol !== "https:") throw Error("configuration");
    const timestamp = String(Math.floor(Date.now() / 1000));
    const response = await fetch(url, {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(30000),
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        "X-Mail-Timestamp": timestamp,
        "X-Mail-Signature": createHmac("sha256", process.env.MAIL_API_SECRET!)
          .update(timestamp)
          .digest("hex"),
        "Idempotency-Key": `ticket-mail-${id}`,
      },
      body: JSON.stringify(payload),
    });
    await response.body?.cancel();
    if (!response.ok) throw Error("HTTP_" + response.status);
  }
  /**
   * Delivers one outbox row. Safe to call concurrently and repeatedly: the row is claimed with
   * FOR UPDATE SKIP LOCKED plus a lock token, and only pending (or abandoned 'sending') rows
   * are picked up. 'retry' means the caller (Cloud Tasks or the inline timer) should try again.
   */
  async processOne(job: OutboxJob): Promise<ProcessResult> {
    if (!this.enabled() || !isOutboxJob(job)) return "noop";
    const { table, id } = job;
    const token = randomUUID();
    const row = await this.db.transaction(async (tx: any) => {
      const found = (
        await tx.query(
          `SELECT * FROM ${table} WHERE id=$1 AND (status='pending' OR (status='sending' AND locked_at<now()-interval '5 minutes')) FOR UPDATE SKIP LOCKED`,
          [id],
        )
      ).rows[0];
      if (!found) return null;
      await tx.query(
        `UPDATE ${table} SET status='sending',attempts=attempts+1,locked_at=now(),lock_token=$2 WHERE id=$1`,
        [id, token],
      );
      return { ...found, attempts: found.attempts + 1 };
    });
    if (!row) return "noop";
    const finish = (sets: string, params: any[] = []) =>
      this.db.query(
        `UPDATE ${table} SET ${sets},lock_token=NULL WHERE id=$1 AND lock_token=$2`,
        [id, token, ...params],
      );
    const smtp = mailTransport() === "smtp";
    if (table === "mail_outbox") {
      // Re-check deactivation before dispatch; use the original intended recipient address.
      const user = (
        await this.db.query("SELECT active FROM users WHERE id=$1", [row.user_id])
      ).rows[0];
      if (!user?.active) {
        await finish("status='skipped',last_error='inactive_user'");
        return "skipped";
      }
    }
    let deliver: () => Promise<unknown>;
    if (smtp) {
      let message: any;
      try {
        message = buildSmtpMessage(table, row);
      } catch {
        // Bad stored data (e.g. an unusable link) will not fix itself on retry.
        await finish("status='failed',last_error='render_failed'");
        return "failed";
      }
      deliver = () => this.smtp.sendMail(message);
    } else {
      let payload: any;
      let idempotencyId: string | number;
      if (table === "auth_mail_outbox") {
        const template = this.authTemplate(row.kind);
        if (!template) {
          await finish("status='skipped',last_error='template_not_configured'");
          return "skipped";
        }
        payload = { ...row.payload, template };
        idempotencyId = `auth-${id}`;
      } else {
        payload = {
          ...row.payload,
          template:
            row.kind === "closed"
              ? process.env.MAIL_TEMPLATE_CLOSED
              : process.env.MAIL_TEMPLATE_ASSIGNED,
        };
        idempotencyId = id;
      }
      deliver = () => this.send(payload, idempotencyId);
    }
    try {
      await deliver();
      await finish(
        table === "auth_mail_outbox"
          ? "status='sent',sent_at=now(),last_error=NULL,payload=jsonb_set(payload,'{data,link}','\"[redacted]\"')"
          : "status='sent',sent_at=now(),last_error=NULL",
      );
      return "sent";
    } catch (error: any) {
      const { reason, permanent } = smtp
        ? smtpFailure(error)
        : {
            reason: /^HTTP_\d{3}$/.test(error?.message) ? error.message : "delivery_failed",
            permanent: false,
          };
      const failed = permanent || row.attempts >= MAX_ATTEMPTS;
      await finish(
        "status=$3,last_error=$4,next_attempt_at=now()+($5 * interval '1 second')",
        [failed ? "failed" : "pending", reason, retryDelaySeconds(row.attempts)],
      );
      return failed ? "failed" : "retry";
    }
  }
  /** Delivers due rows of one table directly (maintenance and tests; production uses dispatch). */
  private async processDue(table: OutboxTable) {
    if (!this.enabled()) return;
    const { rows } = await this.db.query(
      `SELECT id FROM ${table} WHERE (status='pending' AND next_attempt_at<=now()) OR (status='sending' AND locked_at<now()-interval '5 minutes') ORDER BY id LIMIT 10`,
    );
    for (const row of rows) await this.processOne({ table, id: row.id });
  }
  processBatch() {
    return this.processDue("mail_outbox");
  }
  processAuthBatch() {
    return this.processDue("auth_mail_outbox");
  }
}

/** PLATFORM_NOTIFY_EMAIL: comma separated; "off" disables. Defaults to destek@bekatos.com. */
export function platformNoticeRecipients(env = process.env): string[] {
  const raw = env.PLATFORM_NOTIFY_EMAIL ?? "destek@bekatos.com";
  if (/^\s*(off|false|none|0)?\s*$/i.test(raw)) return [];
  return raw.split(",").map((s) => s.trim()).filter((s) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(s));
}
