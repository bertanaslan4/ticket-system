import { before, after, test } from "node:test";
import assert from "node:assert/strict";
import { openDb } from "../server/db.js";
import { createApp } from "../server/app.js";
import { bootstrapAdmin } from "../server/platform-setup.js";
import { resetDemoTenant } from "../server/demo-tenant.js";

const ADMIN_PASSWORD = "Platform-2026-secret";
const DEMO_PASSWORD = "DemoPass2026!";
let db, app, base, demoTenantId;

async function call(cookie, path, body, { method, headers } = {}) {
  const r = await fetch(base + "/api" + path, {
    method: method || (body !== undefined ? "POST" : "GET"),
    headers: { Cookie: cookie || "", ...(typeof body === "string" ? {} : { "Content-Type": "application/json" }), ...headers },
    ...(body !== undefined ? { body: typeof body === "string" ? body : JSON.stringify(body) } : {}),
  });
  const textBody = await r.text();
  let data;
  try { data = JSON.parse(textBody); } catch { data = textBody; }
  return { status: r.status, data, cookie: r.headers.get("set-cookie")?.split(";")[0] };
}
const login = async (email, password) => (await call(null, "/login", { email, password })).cookie;
const demoTicketCount = async () =>
  Number((await db.query("SELECT count(*)::int n FROM tickets WHERE tenant_id=$1", [demoTenantId])).rows[0].n);

before(async () => {
  db = await openDb({ url: null, dir: ":memory:" });
  // Empty production-like database: schema only, no seed.
  await bootstrapAdmin(db, { email: "bertan@bekatos.com", password: ADMIN_PASSWORD, name: "Bertan Aslan" });
  demoTenantId = (await resetDemoTenant(db, { password: DEMO_PASSWORD })).tenantId;
  app = await createApp(db);
  await app.listen(0, "127.0.0.1");
  base = await app.getUrl();
});
after(async () => { await app?.close(); });

test("bootstrapAdmin creates the platform contractor and admin once", async () => {
  const admin = (await db.query("SELECT u.tenant_id, u.system_role, o.kind, o.name FROM users u JOIN organizations o ON o.id=u.org_id WHERE u.email='bertan@bekatos.com'")).rows[0];
  assert.deepEqual(admin, { tenant_id: 1, system_role: "super_admin", kind: "contractor", name: "Bekatos" });
  await assert.rejects(
    bootstrapAdmin(db, { email: "other@bekatos.com", password: ADMIN_PASSWORD }),
    /zaten var/,
  );
  await assert.rejects(bootstrapAdmin(db, { email: "x@bekatos.com", password: "short" }), /12 karakter/);
  const me = await call(await login("bertan@bekatos.com", ADMIN_PASSWORD), "/me");
  assert.equal(me.status, 200);
  assert.equal(me.data.is_platform_admin, true);
});

test("Demo admin works inside its own tenant only", async () => {
  const cookie = await login("super@bekatos.com", DEMO_PASSWORD);
  assert.ok(cookie, "demo login");
  const me = await call(cookie, "/me");
  assert.equal(me.data.role, "super_admin");
  assert.equal(me.data.tenant_is_demo, true);
  assert.equal(me.data.is_platform_admin, false);
  assert.equal((await call(cookie, "/admin/tenants")).status, 403);
  assert.equal((await call(cookie, "/admin/storage")).status, 403);
  const users = await call(cookie, "/admin/users");
  assert.equal(users.status, 200);
  assert.ok(users.data.every((u) => u.email !== "bertan@bekatos.com"), "platform admin is invisible");
  // Customers link only to demo companies.
  const chains = (await db.query("SELECT support_chain FROM organizations WHERE tenant_id=$1 AND kind='customer'", [demoTenantId])).rows;
  const demoOrgIds = new Set((await db.query("SELECT id FROM organizations WHERE tenant_id=$1", [demoTenantId])).rows.map((r) => r.id));
  for (const { support_chain } of chains) for (const id of support_chain) assert.ok(demoOrgIds.has(id));
});

test("Demo blocks account takeover, outbound integrations, payments and uploads", async () => {
  const cookie = await login("super@bekatos.com", DEMO_PASSWORD);
  const superId = (await call(cookie, "/me")).data.id;
  const blocked = async (path, body, opts) => {
    const r = await call(cookie, path, body, opts);
    assert.equal(r.status, 403, `${path} should be blocked, got ${r.status}`);
    return r;
  };
  await blocked("/me/password", { currentPassword: DEMO_PASSWORD, newPassword: "Taken2026!x", confirmPassword: "Taken2026!x" });
  await blocked("/me/verify-email/resend", {});
  await blocked("/admin/integrations/smtp", { smtp_host: "evil.example" });
  await blocked("/admin/integrations/webhooks", { webhook_slack_url: "https://evil.example/hook" });
  await blocked("/billing/stripe/checkout", { plan: "pro" });
  await blocked(`/admin/users/${superId}`, { name: "Hacked", email: "hacker@evil.example", password: "Hacked2026!xx", active: false });
  await blocked(`/admin/users/${superId}/delete`, {});
  const form = new FormData();
  form.append("payload", JSON.stringify({ title: "Dosyalı", description: "Dosya yükleme denemesi" }));
  form.append("files", new Blob(["x"]), "a.txt");
  const upload = await fetch(base + "/api/tickets", { method: "POST", headers: { Cookie: cookie }, body: form });
  assert.equal(upload.status, 403);
  // Password still works.
  assert.ok(await login("super@bekatos.com", DEMO_PASSWORD));
});

test("Demo never sends mail, even to real addresses", async () => {
  const cookie = await login("super@bekatos.com", DEMO_PASSWORD);
  const org = (await db.query("SELECT id FROM organizations WHERE tenant_id=$1 AND kind='contractor'", [demoTenantId])).rows[0];
  const created = await call(cookie, "/admin/users", {
    name: "Ziyaretçi", email: "visitor@gmail.com", password: "Visitor2026!ok", org_id: org.id, system_role: "member", active: true,
  });
  assert.equal(created.status, 201);
  await call(null, "/public/forgot-password", { email: "super@bekatos.com" });
  await call(null, "/public/forgot-password", { email: "visitor@gmail.com" });
  const rows = (await db.query(
    "SELECT m.status, m.last_error FROM auth_mail_outbox m JOIN users u ON u.id=m.user_id WHERE u.tenant_id=$1 AND m.kind IN ('password_reset','email_verify')",
    [demoTenantId],
  )).rows;
  assert.ok(rows.length >= 2);
  for (const r of rows) assert.deepEqual(r, { status: "skipped", last_error: "demo_address" });
  // The only mail a demo visit causes is the internal notice to the Bekatos team.
  const notices = (await db.query(
    "SELECT m.payload FROM auth_mail_outbox m JOIN users u ON u.id=m.user_id WHERE u.tenant_id=$1 AND m.kind='demo_login'",
    [demoTenantId],
  )).rows;
  for (const r of notices) assert.deepEqual(r.payload.to, ["destek@bekatos.com"]);
});

test("Demo still supports normal work (tickets, AI, automations)", async () => {
  const customer = await login("musteri@ornekmusteri.ornek.demo", DEMO_PASSWORD);
  const before = await demoTicketCount();
  const created = await call(customer, "/tickets", { title: "Demo bileti", description: "Canlı demoda açılan bilet", type: "Hata", severity: "s2" });
  assert.ok([200, 201].includes(created.status), JSON.stringify(created.data));
  assert.equal(await demoTicketCount(), before + 1);
  const admin = await login("super@bekatos.com", DEMO_PASSWORD);
  const triage = await call(admin, "/ai/triage", { title: "Sistem çöktü", description: "Kimse giriş yapamıyor, acil" });
  assert.equal(triage.status === 403, false);
});

test("Reset restores demo data, keeps platform data and rescues a switched platform admin", async () => {
  const platformTicketsBefore = (await db.query("SELECT count(*)::int n FROM tickets WHERE tenant_id=1")).rows[0].n;
  const admin = await login("bertan@bekatos.com", ADMIN_PASSWORD);
  const sw = await call(admin, `/admin/tenants/${demoTenantId}/switch`, {});
  assert.equal(sw.status, 200, JSON.stringify(sw.data));
  assert.equal((await db.query("SELECT tenant_id FROM users WHERE email='bertan@bekatos.com'")).rows[0].tenant_id, demoTenantId);
  await db.query("UPDATE users SET password_hash='x' WHERE email='super@bekatos.com'");

  const again = await resetDemoTenant(db, { password: DEMO_PASSWORD });
  assert.equal(again.tenantId, demoTenantId);
  assert.equal(await demoTicketCount(), 3);
  assert.equal((await db.query("SELECT count(*)::int n FROM users WHERE tenant_id=$1", [demoTenantId])).rows[0].n, 7);
  const bertan = (await db.query("SELECT u.tenant_id, o.tenant_id org_tenant, u.system_role FROM users u JOIN organizations o ON o.id=u.org_id WHERE u.email='bertan@bekatos.com'")).rows[0];
  assert.deepEqual(bertan, { tenant_id: 1, org_tenant: 1, system_role: "super_admin" });
  assert.equal((await db.query("SELECT count(*)::int n FROM tickets WHERE tenant_id=1")).rows[0].n, platformTicketsBefore);
  assert.ok(await login("super@bekatos.com", DEMO_PASSWORD), "password restored");
  assert.equal((await db.query("SELECT count(*)::int n FROM users WHERE email='visitor@gmail.com'")).rows[0].n, 0);
});

test("Reset refuses to touch a non-demo tenant that owns the demo slug", async () => {
  const other = await openDb({ url: null, dir: ":memory:" });
  try {
    await other.query("INSERT INTO tenants(slug,name) VALUES('demo','Gerçek Müşteri')");
    await assert.rejects(resetDemoTenant(other, { password: DEMO_PASSWORD }), /demo olmayan/);
  } finally {
    await other.close();
  }
});
