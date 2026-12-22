import { hashPassword } from "./auth.js";

/**
 * The platform tenant (id 1, created by schema.sql) needs a contractor company before any
 * account can exist. Returns its id; creates "Bekatos" when the tenant has none yet.
 */
export async function ensurePlatformContractor(tx, name = "Bekatos") {
  const found = (
    await tx.query(
      "SELECT id FROM organizations WHERE tenant_id=1 AND kind='contractor' ORDER BY id LIMIT 1",
    )
  ).rows[0];
  if (found) return found.id;
  return (
    await tx.query(
      "INSERT INTO organizations(tenant_id,name,kind,daily_limit) VALUES(1,$1,'contractor',10) RETURNING id",
      [name],
    )
  ).rows[0].id;
}

/**
 * Creates the first platform super admin. Refuses when an active super admin already
 * exists in the platform tenant, so running it twice never adds a second account.
 */
export async function bootstrapAdmin(db, { email, password, name = "Sistem Yöneticisi" }) {
  if (!password || password.length < 12)
    throw Error("NEW_ADMIN_PASSWORD en az 12 karakter olmalıdır.");
  const address = String(email || "").trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(address)) throw Error("Geçerli bir e-posta adresi verin.");
  return db.transaction(async (tx) => {
    await tx.query("LOCK TABLE users IN SHARE ROW EXCLUSIVE MODE");
    const existing = await tx.query(
      "SELECT id FROM users WHERE tenant_id=1 AND system_role='super_admin' AND active=true",
    );
    if (existing.rows.length)
      throw Error("Aktif süper admin zaten var. Yönetim ekranını kullanın.");
    if ((await tx.query("SELECT 1 FROM users WHERE lower(email)=$1", [address])).rows.length)
      throw Error("Bu e-posta adresi zaten kullanılıyor.");
    const orgId = await ensurePlatformContractor(tx);
    return (
      await tx.query(
        "INSERT INTO users(tenant_id,org_id,name,email,password_hash,system_role,email_verified_at) VALUES(1,$1,$2,$3,$4,'super_admin',now()) RETURNING id",
        [orgId, name, address, hashPassword(password)],
      )
    ).rows[0].id;
  });
}
