import { fail } from "../common/domain.js";

/** Latest version of every legal document, one row per kind. */
export const latestDocumentsSql = `SELECT DISTINCT ON (kind) id, kind, version, title, url, required, published_at
  FROM legal_documents ORDER BY kind, published_at DESC, id DESC`;

export type ConsentMeta = { ip?: string | null; userAgent?: string | null };

export function requestMeta(req: any): ConsentMeta {
  const ua = String(req?.headers?.["user-agent"] || "").slice(0, 400) || null;
  return { ip: req?.ip || null, userAgent: ua };
}

/**
 * Signup and invite-join must carry both checkboxes: the terms and privacy policy are
 * accepted, and the KVKK notice has been read. Marketing consent is optional and separate.
 */
export function requireSignupConsents(body: any) {
  if (body?.accept_terms !== true || body?.acknowledge_kvkk !== true)
    fail(400, "legal_acceptance_required");
  return { marketing: body?.marketing_consent === true };
}

/** Records acceptance of the given document kinds' latest versions for one user. */
export async function recordConsents(
  tx: any,
  userId: number,
  kinds: string[],
  meta: ConsentMeta = {},
) {
  if (!kinds.length) return [];
  const docs = (await tx.query(latestDocumentsSql)).rows.filter((d: any) =>
    kinds.includes(d.kind),
  );
  for (const doc of docs)
    await tx.query(
      `INSERT INTO user_consents(user_id, document_id, ip, user_agent) VALUES($1,$2,$3,$4)
       ON CONFLICT (user_id, document_id) DO UPDATE SET withdrawn_at=NULL, accepted_at=now(), ip=EXCLUDED.ip, user_agent=EXCLUDED.user_agent`,
      [userId, doc.id, meta.ip ?? null, meta.userAgent ?? null],
    );
  return docs;
}

/** Signup/join: every required document plus marketing when the box was ticked. */
export async function recordSignupConsents(
  tx: any,
  userId: number,
  marketing: boolean,
  meta: ConsentMeta,
) {
  const required = (await tx.query(latestDocumentsSql)).rows
    .filter((d: any) => d.required)
    .map((d: any) => d.kind);
  return recordConsents(tx, userId, marketing ? [...required, "marketing"] : required, meta);
}

/** Required documents whose latest version this user has not accepted (or withdrew). */
export async function pendingLegal(db: any, userId: number) {
  return (
    await db.query(
      `SELECT d.id, d.kind, d.version, d.title, d.url FROM (${latestDocumentsSql}) d
       WHERE d.required AND NOT EXISTS (
         SELECT 1 FROM user_consents c WHERE c.user_id=$1 AND c.document_id=d.id AND c.withdrawn_at IS NULL)
       ORDER BY d.kind`,
      [userId],
    )
  ).rows;
}

/** Whether the latest marketing text is currently accepted. */
export async function marketingAccepted(db: any, userId: number) {
  return Boolean(
    (
      await db.query(
        `SELECT 1 FROM (${latestDocumentsSql}) d JOIN user_consents c ON c.document_id=d.id
         WHERE d.kind='marketing' AND c.user_id=$1 AND c.withdrawn_at IS NULL`,
        [userId],
      )
    ).rows[0],
  );
}
