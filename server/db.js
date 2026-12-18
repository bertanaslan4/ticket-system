import { mkdir, readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import pg from "pg";

// Work that must only happen once the transaction is durable (e.g. handing an outbox row to a
// queue) registers itself with tx.afterCommit(fn). Callbacks never run after a rollback, and a
// failing callback is logged rather than turned into a failed request: the row is already saved.
function runAfterCommit(callbacks) {
  for (const callback of callbacks)
    Promise.resolve()
      .then(callback)
      .catch((error) =>
        console.error("afterCommit callback failed", error?.message || error),
      );
}

async function withAfterCommit(begin, fn) {
  const callbacks = [];
  const result = await begin(async (tx) => {
    tx.afterCommit = (callback) => callbacks.push(callback);
    try {
      return await fn(tx);
    } finally {
      // Pooled clients are reused; never leave a hook pointing at a finished transaction.
      delete tx.afterCommit;
    }
  });
  runAfterCommit(callbacks);
  return result;
}

export async function openDb({
  url = process.env.DATABASE_URL,
  dir = process.env.DATA_DIR || "./data",
} = {}) {
  let db;
  if (url) {
    const pool = new pg.Pool({ connectionString: url });
    const begin = async (fn) => {
      const c = await pool.connect();
      try {
        await c.query("BEGIN");
        const r = await fn(c);
        await c.query("COMMIT");
        return r;
      } catch (e) {
        await c.query("ROLLBACK");
        throw e;
      } finally {
        c.release();
      }
    };
    db = {
      query: (s, p) => pool.query(s, p),
      exec: (s) => pool.query(s),
      close: () => pool.end(),
      transaction: (fn) => withAfterCommit(begin, fn),
    };
  } else {
    if (dir !== ":memory:") await mkdir(resolve(dir), { recursive: true });
    db = new PGlite(dir === ":memory:" ? undefined : resolve(dir));
    const begin = db.transaction.bind(db);
    db.transaction = (fn) => withAfterCommit(begin, fn);
  }
  await db.exec(
    await readFile(new URL("./schema.sql", import.meta.url), "utf8"),
  );
  return db;
}
