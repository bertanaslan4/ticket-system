import { hashPassword } from "./auth.js";
import { ensurePlatformContractor } from "./platform-setup.js";

export const DEMO_SLUG = "demo";
export const DEMO_ADMIN_EMAIL = "super@bekatos.com";

// Tables holding demo rows, children before parents. A table added later without being listed
// here makes the final DELETEs fail on a foreign key, which rolls the whole reset back.
const tenantTables = [
  "automation_logs", "automation_rules", "csat_surveys", "task_worklogs", "tasks",
  "knowledge_base", "push_outbox", "push_tokens", "iap_transactions", "mail_outbox",
  "attachments", "events", "admin_audit", "user_consents",
];

/**
 * Creates the public live-demo tenant, or wipes and recreates its data. Only rows whose
 * tenant_id is the demo tenant are touched. Platform admins who switched into the demo are
 * moved back to the platform tenant instead of being deleted. Runs in one transaction.
 * Returns { tenantId, removedAttachments }.
 */
export async function resetDemoTenant(db, { password, adminEmail = DEMO_ADMIN_EMAIL }) {
  if (!password || password.length < 8) throw Error("DEMO_PASSWORD en az 8 karakter olmalıdır.");
  const hash = hashPassword(password);
  return db.transaction(async (tx) => {
    // Serialise concurrent resets (nightly job and a manual run).
    await tx.query("SELECT pg_advisory_xact_lock(hashtext('bekatos-demo-reset'))");
    let tenant = (await tx.query("SELECT id, is_demo FROM tenants WHERE slug=$1", [DEMO_SLUG])).rows[0];
    if (tenant && !tenant.is_demo)
      throw Error(`'${DEMO_SLUG}' slug'ı demo olmayan bir tenant'a ait; sıfırlama durduruldu.`);
    if (!tenant)
      tenant = (
        await tx.query(
          "INSERT INTO tenants(slug,name,is_demo) VALUES($1,'Bekatos Demo',true) RETURNING id",
          [DEMO_SLUG],
        )
      ).rows[0];
    const t = tenant.id;
    if (t === 1) throw Error("Platform tenant'ı demo olarak sıfırlanamaz.");

    // Settings that reach outside the app are cleared on every reset.
    await tx.query(
      `UPDATE tenants SET name='Bekatos Demo', is_demo=true, plan_tier='pro', status='active',
        agent_limit=25, storage_limit_mb=1, industry_template='software', onboarding_dismissed=true,
        ai_copilot_enabled=true, ai_auto_triage=true,
        smtp_host=NULL, smtp_port=NULL, smtp_user=NULL, smtp_pass_encrypted=NULL,
        smtp_from_name=NULL, smtp_from_email=NULL, webhook_teams_url=NULL, webhook_slack_url=NULL
       WHERE id=$1`,
      [t],
    );

    const platformOrg = await ensurePlatformContractor(tx);
    await tx.query(
      "UPDATE users SET tenant_id=1, org_id=$2 WHERE tenant_id=$1 AND platform_admin=true",
      [t, platformOrg],
    );
    const removedAttachments = Number(
      (await tx.query("SELECT count(*)::int n FROM attachments WHERE tenant_id=$1", [t])).rows[0].n,
    );
    for (const table of tenantTables)
      await tx.query(`DELETE FROM ${table} WHERE tenant_id=$1`, [t]);
    await tx.query("DELETE FROM sessions WHERE user_id IN (SELECT id FROM users WHERE tenant_id=$1)", [t]);
    await tx.query("DELETE FROM tickets WHERE tenant_id=$1", [t]);
    await tx.query("DELETE FROM users WHERE tenant_id=$1", [t]);
    await tx.query("UPDATE organizations SET dealer_id=NULL WHERE tenant_id=$1", [t]);
    await tx.query("DELETE FROM organizations WHERE tenant_id=$1", [t]);
    await tx.query("DELETE FROM products WHERE tenant_id=$1", [t]);

    await tx.query(
      "INSERT INTO sla_policies(tenant_id, severity, first_response_target_minutes, resolution_target_minutes) VALUES ($1,'s1',60,240),($1,'s2',240,1440),($1,'s3',480,2880) ON CONFLICT (tenant_id, severity) DO NOTHING",
      [t],
    );
    const product = {};
    for (const name of ["magazapro", "ERP"])
      product[name] = (
        await tx.query("INSERT INTO products(tenant_id,name) VALUES($1,$2) RETURNING id", [t, name])
      ).rows[0].id;
    const org = async (name, kind, dealerId = null, program = null) =>
      (
        await tx.query(
          "INSERT INTO organizations(tenant_id,name,kind,dealer_id,program,product_id,daily_limit) VALUES($1,$2,$3,$4,$5,$6,10) RETURNING id",
          [t, name, kind, dealerId, program, program ? product[program] : null],
        )
      ).rows[0].id;
    const bekatos = await org("Bekatos Demo", "contractor");
    const ornekbayi = await org("Örnek Bayi", "dealer");
    const otherDealer = await org("Diğer Bayi", "dealer");
    const ornekmusteri = await org("Örnek Müşteri", "customer", ornekbayi, "magazapro");
    const otherCustomer = await org("Diğer Müşteri", "customer", otherDealer, "ERP");
    // An explicit chain keeps schema.sql's legacy conversion from linking these customers
    // to the platform tenant's contractor.
    await tx.query("UPDATE organizations SET support_chain=ARRAY[dealer_id,$2::int] WHERE id=ANY($1)", [
      [ornekmusteri, otherCustomer],
      bekatos,
    ]);

    const user = async (orgId, name, email, role = "member") =>
      (
        await tx.query(
          "INSERT INTO users(tenant_id,org_id,name,email,password_hash,system_role,demo_locked,email_verified_at) VALUES($1,$2,$3,$4,$5,$6,true,now()) RETURNING id",
          [t, orgId, name, email, hash, role],
        )
      ).rows[0].id;
    await user(bekatos, "Demo Süper Admin", adminEmail.toLowerCase(), "super_admin");
    const customerUser = await user(ornekmusteri, "Örnek Müşteri Kullanıcısı", "musteri@ornekmusteri.ornek.demo");
    await user(ornekbayi, "Ayşe Demir", "bayi@ornekbayi.ornek.demo");
    await user(ornekbayi, "Mehmet Kaya", "mehmet@ornekbayi.ornek.demo");
    await user(bekatos, "Selin Yılmaz", "destek@bekatos.ornek.demo");
    await user(otherCustomer, "Diğer Müşteri", "diger@musteri.ornek.demo");
    await user(otherDealer, "Diğer Bayi", "diger@bayi.ornek.demo");

    // Visitors should land on the demo, not on the legal acceptance screen.
    await tx.query(
      `INSERT INTO user_consents(user_id, document_id)
       SELECT u.id, d.id FROM users u
       CROSS JOIN (SELECT DISTINCT ON (kind) id, required FROM legal_documents ORDER BY kind, published_at DESC, id DESC) d
       WHERE u.tenant_id=$1 AND d.required
       ON CONFLICT DO NOTHING`,
      [t],
    );

    const tickets = [
      ["Sipariş ekranında stok bilgisi güncellenmiyor", "Mağaza stokları güncellendiğinde sipariş ekranında eski stok miktarı görüntüleniyor. Sayfa yenilendiğinde sorun devam ediyor.", "Hata", "s1"],
      ["Satış raporuna tarih filtresi eklenmesi", "Satış raporunda başlangıç ve bitiş tarihine göre filtreleme yapabilmek istiyoruz.", "İstek", "s3"],
      ["Ürün görselleri geç yükleniyor", "Ürün listesinde görsellerin yüklenmesi uzun sürüyor.", "Hata", "s2"],
    ];
    for (const [title, description, type, severity] of tickets) {
      const ticket = (
        await tx.query(
          `INSERT INTO tickets(tenant_id,customer_id,dealer_id,created_by,program,product_id,title,description,type,severity,owner_org_id)
           VALUES($1,$2,$3,$4,'magazapro',$5,$6,$7,$8,$9,$3) RETURNING id`,
          [t, ornekmusteri, ornekbayi, customerUser, product.magazapro, title, description, type, severity],
        )
      ).rows[0];
      await tx.query(
        "INSERT INTO events(ticket_id,actor_id,kind,visibility,body) VALUES($1,$2,'created','public','Bilet oluşturuldu ve Örnek Bayi havuzuna iletildi.')",
        [ticket.id, customerUser],
      );
    }
    return { tenantId: t, removedAttachments };
  });
}
