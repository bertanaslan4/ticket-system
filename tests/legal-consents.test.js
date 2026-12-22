import { before, after, test } from "node:test";
import assert from "node:assert/strict";
import { openDb } from "../server/db.js";
import { createApp } from "../server/app.js";
import { bootstrapAdmin } from "../server/platform-setup.js";
import { resetDemoTenant } from "../server/demo-tenant.js";

const ADMIN_PASSWORD = "Platform-2026-secret";
const PASSWORD = "Password123!";
let db, app, base, n = 0;

async function call(cookie, path, body, headers = {}) {
  const r = await fetch(base + "/api" + path, {
    method: body !== undefined ? "POST" : "GET",
    headers: { Cookie: cookie || "", "Content-Type": "application/json", ...headers },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  return { status: r.status, data: await r.json(), cookie: r.headers.get("set-cookie")?.split(";")[0] };
}
const login = async (email, password) => (await call(null, "/login", { email, password })).cookie;
const consentRows = async (email) =>
  (await db.query(
    `SELECT d.kind, c.withdrawn_at IS NOT NULL withdrawn, c.ip IS NOT NULL has_ip, c.user_agent
     FROM user_consents c JOIN legal_documents d ON d.id=c.document_id JOIN users u ON u.id=c.user_id
     WHERE u.email=$1 ORDER BY d.kind`, [email])).rows;
function signupBody(extra = {}) {
  n += 1;
  return { company_name: `Hukuk Test ${n}`, admin_name: "Ayşe Yılmaz", email: `owner${n}@legal-test.io`, password: PASSWORD, ...extra };
}

before(async () => {
  db = await openDb({ url: null, dir: ":memory:" });
  await bootstrapAdmin(db, { email: "bertan@bekatos.com", password: ADMIN_PASSWORD });
  await resetDemoTenant(db, { password: "DemoPass2026!" });
  app = await createApp(db);
  await app.listen(0, "127.0.0.1");
  base = await app.getUrl();
});
after(async () => { await app?.close(); });

test("Public legal list returns the latest version of each document", async () => {
  const r = await call(null, "/public/legal");
  assert.equal(r.status, 200);
  const byKind = Object.fromEntries(r.data.map((d) => [d.kind, d]));
  assert.deepEqual(Object.keys(byKind).sort(), ["kvkk", "marketing", "privacy", "terms"]);
  assert.equal(byKind.marketing.required, false);
  for (const k of ["terms", "privacy", "kvkk"]) assert.equal(byKind[k].required, true);
  assert.equal(byKind.kvkk.url, "/legal/kvkk");
});

test("Signup requires both approvals and records them with IP and user agent", async () => {
  for (const extra of [{}, { accept_terms: true }, { acknowledge_kvkk: true }, { accept_terms: "true", acknowledge_kvkk: true }]) {
    const r = await call(null, "/public/signup", signupBody(extra));
    assert.equal(r.status, 400, JSON.stringify(extra));
    assert.equal(r.data.errorKey, "legal_acceptance_required");
  }
  assert.equal((await db.query("SELECT count(*)::int n FROM users WHERE email LIKE '%@legal-test.io'")).rows[0].n, 0);

  const body = signupBody({ accept_terms: true, acknowledge_kvkk: true });
  const r = await call(null, "/public/signup", body, { "User-Agent": "LegalTest/1.0" });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const rows = await consentRows(body.email);
  assert.deepEqual(rows.map((x) => x.kind), ["kvkk", "privacy", "terms"]);
  assert.ok(rows.every((x) => x.has_ip && x.user_agent === "LegalTest/1.0" && !x.withdrawn));
  const me = await call(r.cookie, "/me");
  assert.deepEqual(me.data.pending_legal, []);
});

test("Marketing consent is optional, separate and can be withdrawn without losing the record", async () => {
  const body = signupBody({ accept_terms: true, acknowledge_kvkk: true, marketing_consent: true });
  const r = await call(null, "/public/signup", body);
  assert.equal(r.status, 200);
  assert.deepEqual((await consentRows(body.email)).map((x) => x.kind), ["kvkk", "marketing", "privacy", "terms"]);
  let mine = await call(r.cookie, "/me/consents");
  assert.equal(mine.data.marketing, true);

  mine = await call(r.cookie, "/me/consents", { marketing: false });
  assert.equal(mine.status, 200);
  assert.equal(mine.data.marketing, false);
  const marketing = (await consentRows(body.email)).find((x) => x.kind === "marketing");
  assert.equal(marketing.withdrawn, true, "withdrawal keeps the row");
  assert.deepEqual(mine.data.pending, [], "required documents stay accepted");

  mine = await call(r.cookie, "/me/consents", { marketing: true });
  assert.equal(mine.data.marketing, true);
  assert.equal((await call(r.cookie, "/me/consents", { accept: ["cookies"] })).status, 400);
});

test("Invite-code join requires the same approvals", async () => {
  const owner = await call(null, "/public/signup", signupBody({ accept_terms: true, acknowledge_kvkk: true }));
  const code = owner.data.tenant.invite_code;
  const join = (extra) => call(null, "/public/join", { invite_code: code, name: "Müşteri", email: `cust${++n}@legal-test.io`, password: PASSWORD, ...extra });
  const refused = await join({});
  assert.equal(refused.status, 400);
  assert.equal(refused.data.errorKey, "legal_acceptance_required");
  const ok = await join({ accept_terms: true, acknowledge_kvkk: true });
  assert.equal(ok.status, 200, JSON.stringify(ok.data));
  assert.deepEqual((await call(ok.cookie, "/me")).data.pending_legal, []);
});

test("Accounts created without the form are asked on login; a new version asks again", async () => {
  const admin = await login("bertan@bekatos.com", ADMIN_PASSWORD);
  let me = await call(admin, "/me");
  assert.deepEqual(me.data.pending_legal.map((d) => d.kind), ["kvkk", "privacy", "terms"]);

  const accepted = await call(admin, "/me/consents", { accept: ["terms", "privacy", "kvkk"] });
  assert.equal(accepted.status, 200);
  assert.deepEqual(accepted.data.pending, []);
  assert.deepEqual((await call(admin, "/me")).data.pending_legal, []);

  await db.query("INSERT INTO legal_documents(kind,version,title,url,required,published_at) VALUES('terms','2027-01-01','Üyelik ve Kullanım Sözleşmesi','/legal/terms',true, now() + interval '1 second')");
  me = await call(admin, "/me");
  assert.deepEqual(me.data.pending_legal.map((d) => [d.kind, d.version]), [["terms", "2027-01-01"]]);
  await call(admin, "/me/consents", { accept: ["terms"] });
  assert.deepEqual((await call(admin, "/me")).data.pending_legal, []);
  const history = (await call(admin, "/me/consents")).data.history.filter((h) => h.kind === "terms");
  assert.deepEqual(history.map((h) => h.version).sort(), ["2026-12-22", "2027-01-01"], "old acceptance kept");
});

test("Admin consent list is limited to the admin's own workspace", async () => {
  const owner = await call(null, "/public/signup", signupBody({ accept_terms: true, acknowledge_kvkk: true }));
  const list = await call(owner.cookie, "/admin/consents");
  assert.equal(list.status, 200);
  assert.ok(list.data.length >= 3);
  assert.ok(list.data.every((row) => row.email === owner.data.user.email), "only this tenant's users");
  const demoCustomer = await login("musteri@ornekmusteri.ornek.demo", "DemoPass2026!");
  assert.equal((await call(demoCustomer, "/admin/consents")).status, 403);
});

test("Demo accounts start with the required approvals so visitors are not blocked", async () => {
  await resetDemoTenant(db, { password: "DemoPass2026!" });
  const demo = await login("super@bekatos.com", "DemoPass2026!");
  assert.deepEqual((await call(demo, "/me")).data.pending_legal, []);
});
