// Creates the public live-demo tenant or resets it to its starting data.
// DEMO_PASSWORD is required (the password published on bekatos.com); DEMO_ADMIN_EMAIL is optional.
// Safe to run repeatedly; the nightly Cloud Run job runs exactly this.
import { existsSync } from "node:fs";
import { openDb } from "../server/db.js";
import { resetDemoTenant, DEMO_ADMIN_EMAIL } from "../server/demo-tenant.js";
if (existsSync(".env")) process.loadEnvFile(".env");
const db = await openDb();
try {
  const result = await resetDemoTenant(db, {
    password: process.env.DEMO_PASSWORD,
    adminEmail: process.env.DEMO_ADMIN_EMAIL || DEMO_ADMIN_EMAIL,
  });
  if (result.removedAttachments)
    console.warn(`${result.removedAttachments} demo eki kaydı silindi; dosyaları depolamada kalmış olabilir.`);
  console.log(`Demo tenant hazır (id ${result.tenantId}).`);
} finally {
  await db.close();
}
