// Creates the first platform super admin in a new environment.
// NEW_ADMIN_PASSWORD (min. 12 chars) is required; NEW_ADMIN_EMAIL and NEW_ADMIN_NAME are optional.
import { existsSync } from "node:fs";
import { openDb } from "../server/db.js";
import { bootstrapAdmin } from "../server/platform-setup.js";
if (existsSync(".env")) process.loadEnvFile(".env");
const db = await openDb();
try {
  await bootstrapAdmin(db, {
    email: process.env.NEW_ADMIN_EMAIL || "admin@bekatos.local",
    password: process.env.NEW_ADMIN_PASSWORD,
    name: process.env.NEW_ADMIN_NAME || undefined,
  });
  console.log("Süper admin oluşturuldu.");
} finally {
  await db.close();
}
