import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { openDb } from "../server/db.js";
import { seed } from "../server/seed.js";
import { MailService } from "../build/server/mail/mail.service.js";
import {
  CloudTasksDispatcher,
  InlineDispatcher,
  createDispatcher,
} from "../build/server/mail/mail-dispatcher.js";
import { verifyTaskToken } from "../build/server/mail/mail-worker.controller.js";

let db, mail;
const user = { id: 1, name: "Test Customer", email: "customer@firma.com.tr" };
const ticket = { id: 1, title: "Örnek istem", program: "magazapro", severity: "s2" };
const settle = () => new Promise((resolve) => setTimeout(resolve, 50));
let originalFetch;
let sent;
let respond;

async function newEvent() {
  return (
    await db.query(
      "INSERT INTO events(ticket_id,actor_id,kind,visibility,body) VALUES(1,2,'assigned','public','x') RETURNING id",
    )
  ).rows[0].id;
}

before(async () => {
  Object.assign(process.env, {
    MAIL_API_URL: "https://mail.example.com/send",
    MAIL_API_SECRET: "test-secret",
    MAIL_TEMPLATE_CLOSED: "support_request_closed",
    MAIL_TEMPLATE_ASSIGNED: "support_request_assigned",
    MAIL_TEMPLATE_PASSWORD_RESET: "password_reset",
    MAIL_ENABLED: "true",
  });
  delete process.env.MAIL_DISPATCH;
  db = await openDb({ url: null, dir: ":memory:" });
  await seed(db);
  await db.query("UPDATE users SET active=true WHERE id=1");
  mail = new MailService(db);
  originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, options) => {
    sent.push({ url: String(url), body: JSON.parse(options.body), key: options.headers["Idempotency-Key"] });
    return new Response("", { status: respond() });
  };
});
beforeEach(() => {
  sent = [];
  respond = () => 200;
});
after(async () => {
  globalThis.fetch = originalFetch;
  mail.onModuleDestroy();
  await db.close();
});

test("Mail is delivered right after commit, with no polling loop", async () => {
  assert.equal(mail.dispatcher.mode, "inline");
  const eventId = await newEvent();
  await db.transaction(async (tx) => {
    await mail.enqueue(tx, eventId, "assigned", ticket, [user]);
    // Inside the transaction nothing may leave the process yet.
    assert.equal(sent.length, 0);
  });
  await settle();
  assert.equal(sent.length, 1);
  const row = (await db.query("SELECT * FROM mail_outbox WHERE event_id=$1", [eventId])).rows[0];
  assert.equal(row.status, "sent");
  assert.ok(row.dispatched_at);
  assert.equal(row.lock_token, null);
});

test("A rolled back transaction never dispatches", async () => {
  const eventId = await newEvent();
  await assert.rejects(
    db.transaction(async (tx) => {
      await mail.enqueue(tx, eventId, "assigned", ticket, [user]);
      throw Error("rollback");
    }),
  );
  await settle();
  assert.equal(sent.length, 0);
  assert.equal((await db.query("SELECT * FROM mail_outbox WHERE event_id=$1", [eventId])).rows.length, 0);
});

test("Dispatching the same row twice sends it once", async () => {
  const eventId = await newEvent();
  mail.setDispatcher({ mode: "inline", dispatch: async () => {} });
  await db.transaction((tx) => mail.enqueue(tx, eventId, "assigned", ticket, [user]));
  await settle();
  const { id } = (await db.query("SELECT id FROM mail_outbox WHERE event_id=$1", [eventId])).rows[0];
  const job = { table: "mail_outbox", id };
  const results = await Promise.all([mail.processOne(job), mail.processOne(job), mail.processOne(job)]);
  assert.equal(results.filter((r) => r === "sent").length, 1);
  assert.equal(await mail.processOne(job), "noop");
  assert.equal(sent.length, 1);
  mail.setDispatcher(createDispatcher((j) => mail.processOne(j)));
});

test("Failures ask for a retry and give up after five attempts", async () => {
  const eventId = await newEvent();
  mail.setDispatcher({ mode: "inline", dispatch: async () => {} });
  await db.transaction((tx) => mail.enqueue(tx, eventId, "assigned", ticket, [user]));
  await settle();
  const { id } = (await db.query("SELECT id FROM mail_outbox WHERE event_id=$1", [eventId])).rows[0];
  respond = () => 503;
  const results = [];
  for (let i = 0; i < 5; i++) results.push(await mail.processOne({ table: "mail_outbox", id }));
  assert.deepEqual(results, ["retry", "retry", "retry", "retry", "failed"]);
  const row = (await db.query("SELECT status,attempts,last_error FROM mail_outbox WHERE id=$1", [id])).rows[0];
  assert.deepEqual(row, { status: "failed", attempts: 5, last_error: "HTTP_503" });
  mail.setDispatcher(createDispatcher((j) => mail.processOne(j)));
});

test("Inline retries are per-row timers that succeed later", async () => {
  let calls = 0;
  const dispatcher = new InlineDispatcher(async () => (++calls < 3 ? "retry" : "sent"), () => 0.01);
  await dispatcher.dispatch({ table: "mail_outbox", id: 1 });
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.equal(calls, 3);
  dispatcher.close();
});

test("Auth mail redacts the link after delivery", async () => {
  await db.transaction((tx) =>
    mail.enqueueAuthMail(tx, user, "password_reset", "https://x.test/login?reset=secret-token"),
  );
  await settle();
  assert.equal(sent.length, 1);
  assert.equal(sent[0].body.data.link, "https://x.test/login?reset=secret-token");
  assert.match(sent[0].key, /^ticket-mail-auth-\d+$/);
  const row = (await db.query("SELECT status,payload FROM auth_mail_outbox ORDER BY id DESC LIMIT 1")).rows[0];
  assert.equal(row.status, "sent");
  assert.equal(row.payload.data.link, "[redacted]");
});

test("Recovery hands off committed rows that were never dispatched", async () => {
  const eventId = await newEvent();
  mail.setDispatcher({ mode: "inline", dispatch: async () => { throw Error("queue down"); } });
  await db.transaction((tx) => mail.enqueue(tx, eventId, "assigned", ticket, [user]));
  await settle();
  const { id, dispatched_at } = (await db.query("SELECT id,dispatched_at FROM mail_outbox WHERE event_id=$1", [eventId])).rows[0];
  assert.equal(dispatched_at, null);
  await db.query("UPDATE mail_outbox SET created_at=now()-interval '5 minutes' WHERE id=$1", [id]);
  mail.setDispatcher(createDispatcher((j) => mail.processOne(j)));
  assert.ok((await mail.recover()) >= 1);
  await settle();
  assert.equal((await db.query("SELECT status FROM mail_outbox WHERE id=$1", [id])).rows[0].status, "sent");
});

test("Nothing is dispatched while mail is disabled", async () => {
  process.env.MAIL_ENABLED = "false";
  try {
    const eventId = await newEvent();
    await db.transaction((tx) => mail.enqueue(tx, eventId, "assigned", ticket, [user]));
    await settle();
    assert.equal(sent.length, 0);
    const row = (await db.query("SELECT status,dispatched_at FROM mail_outbox WHERE event_id=$1", [eventId])).rows[0];
    assert.equal(row.status, "pending");
    assert.equal(row.dispatched_at, null);
  } finally {
    process.env.MAIL_ENABLED = "true";
  }
});

test("Cloud Tasks dispatch uses a per-row task name and treats 409 as done", async () => {
  assert.throws(() => createDispatcher(() => {}, { MAIL_DISPATCH: "cloud-tasks" }), /needs/);
  const env = {
    MAIL_DISPATCH: "cloud-tasks",
    MAIL_TASKS_PROJECT: "p",
    MAIL_TASKS_LOCATION: "us-central1",
    MAIL_TASKS_QUEUE: "mail-dispatch",
    MAIL_WORKER_URL: "https://svc.example/api/internal/mail/dispatch",
    MAIL_TASKS_SA: "run@p.iam.gserviceaccount.com",
  };
  const dispatcher = createDispatcher(() => {}, env);
  assert.equal(dispatcher.mode, "cloud-tasks");
  const requests = [];
  dispatcher.auth = {
    getClient: async () => ({
      request: async (req) => {
        requests.push(req);
        if (requests.length === 2) throw Object.assign(Error("exists"), { response: { status: 409 } });
      },
    }),
  };
  await dispatcher.dispatch({ table: "auth_mail_outbox", id: 42 });
  await dispatcher.dispatch({ table: "auth_mail_outbox", id: 42 });
  assert.equal(requests.length, 2);
  const task = requests[0].data.task;
  assert.equal(task.name, "projects/p/locations/us-central1/queues/mail-dispatch/tasks/auth-mail-outbox-42");
  assert.equal(CloudTasksDispatcher.taskId({ table: "mail_outbox", id: 7 }), "mail-outbox-7");
  assert.deepEqual(JSON.parse(Buffer.from(task.httpRequest.body, "base64")), { table: "auth_mail_outbox", id: 42 });
  assert.deepEqual(task.httpRequest.oidcToken, {
    serviceAccountEmail: env.MAIL_TASKS_SA,
    audience: env.MAIL_WORKER_URL,
  });
});

test("Worker only accepts OIDC tokens from the configured service account", async () => {
  const env = {
    MAIL_DISPATCH: "cloud-tasks",
    MAIL_TASKS_PROJECT: "p",
    MAIL_TASKS_LOCATION: "us-central1",
    MAIL_TASKS_QUEUE: "mail-dispatch",
    MAIL_WORKER_URL: "https://svc.example/api/internal/mail/dispatch",
    MAIL_TASKS_SA: "run@p.iam.gserviceaccount.com",
  };
  const saved = { ...process.env };
  Object.assign(process.env, env);
  try {
    const audiences = [];
    const verify = async (token, audience) => {
      audiences.push(audience);
      if (token === "bad") throw Error("invalid signature");
      return { email: token, email_verified: true };
    };
    await assert.rejects(verifyTaskToken(undefined, verify), { status: 401 });
    await assert.rejects(verifyTaskToken("Bearer bad", verify), { status: 401 });
    await assert.rejects(verifyTaskToken("Bearer someone@else.com", verify), { status: 401 });
    await verifyTaskToken(`Bearer ${env.MAIL_TASKS_SA}`, verify);
    assert.ok(audiences.every((a) => a === env.MAIL_WORKER_URL));
  } finally {
    for (const key of Object.keys(env)) if (!(key in saved)) delete process.env[key];
    Object.assign(process.env, saved);
  }
});
