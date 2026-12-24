import { before, after, test } from "node:test";
import assert from "node:assert/strict";
import { openDb } from "../server/db.js";
import { createApp } from "../server/app.js";
import { bootstrapAdmin } from "../server/platform-setup.js";
import { resetDemoTenant } from "../server/demo-tenant.js";
import { buildSmtpMessage } from "../build/server/mail/smtp-transport.js";
import { platformNoticeRecipients } from "../build/server/mail/mail.service.js";

const PASSWORD = "Password123!";
const DEMO_PASSWORD = "DemoPass2026!";
let db, app, base, n = 0;

async function call(path, body, headers = {}) {
  const r = await fetch(base + "/api" + path, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
  return { status: r.status, data: await r.json() };
}
const notices = async (kind) =>
  (await db.query("SELECT a.*, u.email user_email FROM auth_mail_outbox a JOIN users u ON u.id=a.user_id WHERE a.kind=$1 ORDER BY a.id", [kind])).rows;
const consents = { accept_terms: true, acknowledge_kvkk: true };

before(async () => {
  delete process.env.PLATFORM_NOTIFY_EMAIL;
  db = await openDb({ url: null, dir: ":memory:" });
  await bootstrapAdmin(db, { email: "bertan@bekatos.com", password: "Platform-2026-secret" });
  await resetDemoTenant(db, { password: DEMO_PASSWORD });
  app = await createApp(db);
  await app.listen(0, "127.0.0.1");
  base = await app.getUrl();
});
after(async () => { await app?.close(); });

test("A new workspace queues one notice for destek@bekatos.com with the signup details", async () => {
  const email = `owner${++n}@firma-ornek.com.tr`;
  const r = await call("/public/signup", {
    company_name: "Örnek <Lojistik>", admin_name: "Ayşe Yılmaz", email, password: PASSWORD,
    industry_template: "general", marketing_consent: true, ...consents,
  }, { "User-Agent": "NotifyTest/1.0" });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const rows = (await notices("platform_signup")).filter((x) => x.user_email === email);
  assert.equal(rows.length, 1);
  const { payload } = rows[0];
  assert.deepEqual(payload.to, ["destek@bekatos.com"]);
  assert.equal(payload.data.company, "Örnek <Lojistik>");
  assert.equal(payload.data.email, email);
  assert.equal(payload.data.marketing, "Evet");
  assert.equal(payload.data.user_agent, "NotifyTest/1.0");
  assert.ok(payload.data.ip);
  assert.notEqual(rows[0].status, "skipped");
});

test("A rejected signup leaves no notice behind", async () => {
  const before = (await notices("platform_signup")).length;
  const missingConsent = await call("/public/signup", { company_name: "Eksik Onay", admin_name: "Ali Veli", email: `x${++n}@firma-ornek.com.tr`, password: PASSWORD });
  assert.equal(missingConsent.status, 400);
  const duplicate = await call("/public/signup", { company_name: "Tekrar", admin_name: "Ali Veli", email: "bertan@bekatos.com", password: PASSWORD, ...consents });
  assert.equal(duplicate.status, 409);
  assert.equal((await notices("platform_signup")).length, before);
});

test("Joining with an invite code queues a join notice naming the workspace", async () => {
  const owner = await call("/public/signup", { company_name: "Davet Eden Firma", admin_name: "Sahip", email: `owner${++n}@firma-ornek.com.tr`, password: PASSWORD, ...consents });
  const email = `musteri${++n}@musteri-ornek.com.tr`;
  const r = await call("/public/join", { invite_code: owner.data.tenant.invite_code, name: "Müşteri Kişi", email, password: PASSWORD, ...consents });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const rows = (await notices("platform_join")).filter((x) => x.user_email === email);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].payload.data.workspace, "Davet Eden Firma");
  assert.equal(rows[0].payload.data.marketing, "Hayır");
});

test("Placeholder and test addresses do not notify the team", async () => {
  const before = (await notices("platform_signup")).length;
  const r = await call("/public/signup", { company_name: "Deneme", admin_name: "Test Kişi", email: `t${++n}@deneme.test`, password: PASSWORD, ...consents });
  assert.equal(r.status, 200);
  assert.equal((await notices("platform_signup")).length, before);
});

test("Demo logins notify at most once per 15 minutes; normal logins never do", async () => {
  for (let i = 0; i < 3; i++) assert.equal((await call("/login", { email: "super@bekatos.com", password: DEMO_PASSWORD })).status, 200);
  const demo = (await notices("demo_login")).filter((x) => x.user_email === "super@bekatos.com");
  assert.equal(demo.length, 1);
  assert.equal(demo[0].payload.data.email, "super@bekatos.com");
  assert.ok(demo[0].payload.data.workspace);
  // Demo users with placeholder addresses stay quiet.
  assert.equal((await call("/login", { email: "musteri@ornekmusteri.ornek.demo", password: DEMO_PASSWORD })).status, 200);
  assert.equal((await notices("demo_login")).length, 1);
  // A real workspace's login is not a demo visit.
  assert.equal((await call("/login", { email: "bertan@bekatos.com", password: "Platform-2026-secret" })).status, 200);
  assert.equal((await notices("demo_login")).length, 1);
  // A failed demo login does not notify.
  await db.query("DELETE FROM auth_mail_outbox WHERE kind='demo_login'");
  assert.equal((await call("/login", { email: "super@bekatos.com", password: "wrong-password" })).status, 401);
  assert.equal((await notices("demo_login")).length, 0);
});

test("The notice renders as escaped HTML with a descriptive subject", () => {
  const message = buildSmtpMessage("auth_mail_outbox", {
    id: 7, kind: "platform_signup",
    payload: { to: ["destek@bekatos.com"], data: { company: "Örnek <Lojistik>", email: "a@b.com", ip: "1.2.3.4" } },
  }, { MAIL_FROM: "Bekatos Destek <destek@bekatos.com>" });
  assert.equal(message.subject, "Yeni çalışma alanı kaydı · Örnek <Lojistik>");
  assert.ok(message.html.includes("Örnek &lt;Lojistik&gt;"));
  assert.ok(!message.html.includes("<Lojistik>"));
  assert.ok(message.text.includes("IP adresi: 1.2.3.4"));
  assert.deepEqual(message.to, ["destek@bekatos.com"]);
});

test("Recipients come from PLATFORM_NOTIFY_EMAIL and can be turned off", () => {
  assert.deepEqual(platformNoticeRecipients({}), ["destek@bekatos.com"]);
  assert.deepEqual(platformNoticeRecipients({ PLATFORM_NOTIFY_EMAIL: "destek@bekatos.com, bertan@bekatos.com,bozuk" }), ["destek@bekatos.com", "bertan@bekatos.com"]);
  assert.deepEqual(platformNoticeRecipients({ PLATFORM_NOTIFY_EMAIL: "off" }), []);
});
