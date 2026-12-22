import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { openDb } from "../server/db.js";
import { seed } from "../server/seed.js";
import { MailService } from "../build/server/mail/mail.service.js";
import {
  buildSmtpMessage,
  createSmtpTransport,
  fromDomain,
  smtpFailure,
} from "../build/server/mail/smtp-transport.js";

let db, mail, sent, respond;
const user = { id: 1, name: "Ayşe <Demir>", email: "ayse@firma.com.tr" };
const ticket = { id: 1, title: "Kayıt <script>alert(1)</script>", program: "magazapro", severity: "s2" };
const settle = () => new Promise((resolve) => setTimeout(resolve, 50));
const SMTP_ENV = {
  MAIL_ENABLED: "true",
  MAIL_TRANSPORT: "smtp",
  MAIL_SMTP_HOST: "smtp-relay.example.net",
  MAIL_SMTP_PORT: "587",
  MAIL_SMTP_USER: "login@example.net",
  MAIL_SMTP_PASS: "test-only",
  MAIL_FROM: "Bekatos Destek <destek@bekatos.com>",
  MAIL_APP_URL: "https://ticket.bekatos.com",
};

async function newEvent() {
  return (
    await db.query(
      "INSERT INTO events(ticket_id,actor_id,kind,visibility,body) VALUES(1,2,'assigned','public','x') RETURNING id",
    )
  ).rows[0].id;
}

before(async () => {
  for (const key of ["MAIL_API_URL", "MAIL_API_SECRET", "MAIL_TEMPLATE_CLOSED", "MAIL_TEMPLATE_ASSIGNED", "MAIL_DISPATCH"])
    delete process.env[key];
  Object.assign(process.env, SMTP_ENV);
  db = await openDb({ url: null, dir: ":memory:" });
  await seed(db);
  await db.query("UPDATE users SET active=true WHERE id=1");
  mail = new MailService(db);
  mail.setSmtpTransport({
    sendMail: async (message) => {
      sent.push(message);
      const failure = respond();
      if (failure) throw failure;
      return { messageId: message.messageId };
    },
  });
});
beforeEach(() => {
  sent = [];
  respond = () => null;
});
after(async () => {
  await mail.onModuleDestroy();
  await db.close();
});

test("SMTP mode needs only the SMTP account, not the API template keys", () => {
  assert.equal(mail.enabled(), true);
  delete process.env.MAIL_SMTP_PASS;
  assert.equal(mail.enabled(), false);
  process.env.MAIL_SMTP_PASS = SMTP_ENV.MAIL_SMTP_PASS;
});

test("Ticket notifications are rendered locally, escaped and sent after commit", async () => {
  const eventId = await newEvent();
  await db.transaction((tx) => mail.enqueue(tx, eventId, "assigned", ticket, [user]));
  await settle();
  assert.equal(sent.length, 1);
  const m = sent[0];
  assert.equal(m.from, SMTP_ENV.MAIL_FROM);
  assert.deepEqual(m.to, [user.email]);
  assert.equal(m.replyTo, "destek@bekatos.com");
  assert.match(m.subject, /Destek istemi ataması · TK-0001/);
  assert.ok(m.html.includes("Kayıt &lt;script&gt;"));
  assert.equal(m.html.includes("<script>"), false);
  assert.ok(m.html.includes("https://ticket.bekatos.com/tickets/1"));
  const { id } = (await db.query("SELECT id FROM mail_outbox WHERE event_id=$1", [eventId])).rows[0];
  assert.equal(m.messageId, `<ticket-mail-${id}@bekatos.com>`);
  assert.equal((await db.query("SELECT status FROM mail_outbox WHERE id=$1", [id])).rows[0].status, "sent");
});

test("Verification and reset mail work without API templates and the link is redacted after sending", async () => {
  await db.transaction((tx) =>
    mail.enqueueAuthMail(tx, user, "password_reset", "https://ticket.bekatos.com/login?reset=tok123"),
  );
  await settle();
  assert.equal(sent.length, 1);
  assert.equal(sent[0].subject, "Şifre sıfırlama bağlantınız");
  assert.ok(sent[0].html.includes("https://ticket.bekatos.com/login?reset=tok123"));
  assert.ok(sent[0].text.includes("1 saat"));
  assert.ok(sent[0].html.includes("Ayşe &lt;Demir&gt;"));
  const row = (await db.query("SELECT status,payload FROM auth_mail_outbox ORDER BY id DESC LIMIT 1")).rows[0];
  assert.equal(row.status, "sent");
  assert.equal(row.payload.data.link, "[redacted]");
});

test("A permanent SMTP rejection fails at once; a temporary one is retried", async () => {
  respond = () => Object.assign(Error("rejected"), { responseCode: 550 });
  const permanentEvent = await newEvent();
  await db.transaction((tx) => mail.enqueue(tx, permanentEvent, "assigned", ticket, [user]));
  await settle();
  let row = (await db.query("SELECT status,attempts,last_error FROM mail_outbox WHERE event_id=$1", [permanentEvent])).rows[0];
  assert.deepEqual(row, { status: "failed", attempts: 1, last_error: "SMTP_550" });

  mail.setDispatcher({ mode: "inline", dispatch: async () => {} });
  respond = () => Object.assign(Error("try later"), { responseCode: 421 });
  const tempEvent = await newEvent();
  await db.transaction((tx) => mail.enqueue(tx, tempEvent, "assigned", ticket, [user]));
  await settle();
  const { id } = (await db.query("SELECT id FROM mail_outbox WHERE event_id=$1", [tempEvent])).rows[0];
  assert.equal(await mail.processOne({ table: "mail_outbox", id }), "retry");
  row = (await db.query("SELECT status,last_error FROM mail_outbox WHERE id=$1", [id])).rows[0];
  assert.deepEqual(row, { status: "pending", last_error: "SMTP_421" });
  respond = () => null;
  assert.equal(await mail.processOne({ table: "mail_outbox", id }), "sent");
});

test("Stored mail that cannot be rendered is failed instead of retried", async () => {
  mail.setDispatcher({ mode: "inline", dispatch: async () => {} });
  await db.transaction((tx) => mail.enqueueAuthMail(tx, user, "email_verify", "javascript:alert(1)"));
  await settle();
  const { id } = (await db.query("SELECT id FROM auth_mail_outbox ORDER BY id DESC LIMIT 1")).rows[0];
  assert.equal(await mail.processOne({ table: "auth_mail_outbox", id }), "failed");
  assert.equal((await db.query("SELECT last_error FROM auth_mail_outbox WHERE id=$1", [id])).rows[0].last_error, "render_failed");
  assert.equal(sent.length, 0);
});

test("SMTP transport always uses TLS and classifies errors", () => {
  const starttls = createSmtpTransport({ ...SMTP_ENV, MAIL_SMTP_PORT: "587" });
  assert.equal(starttls.options.secure, false);
  assert.equal(starttls.options.requireTLS, true);
  assert.notEqual(starttls.options.tls?.rejectUnauthorized, false);
  const implicit = createSmtpTransport({ ...SMTP_ENV, MAIL_SMTP_PORT: "465" });
  assert.equal(implicit.options.secure, true);
  starttls.close();
  implicit.close();
  assert.equal(fromDomain("Bekatos Destek <destek@bekatos.com>"), "bekatos.com");
  assert.equal(fromDomain("noreply@bekatos.com"), "bekatos.com");
  assert.deepEqual(smtpFailure({ responseCode: 554 }), { reason: "SMTP_554", permanent: true });
  assert.deepEqual(smtpFailure({ responseCode: 451 }), { reason: "SMTP_451", permanent: false });
  assert.deepEqual(smtpFailure({ code: "EAUTH" }), { reason: "SMTP_AUTH", permanent: false });
  assert.deepEqual(smtpFailure(Error("socket hang up")), { reason: "delivery_failed", permanent: false });
  assert.throws(
    () => buildSmtpMessage("auth_mail_outbox", { id: 1, kind: "email_verify", payload: { to: ["a@b.c"], data: { link: "ftp://x" } } }, SMTP_ENV),
    /Invalid account link/,
  );
});
