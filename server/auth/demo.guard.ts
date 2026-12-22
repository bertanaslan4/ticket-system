import { Injectable, CanActivate, ExecutionContext } from "@nestjs/common";
import { DatabaseService } from "../database/database.service.js";
import { fail } from "../common/domain.js";

/**
 * Limits what the public live demo can do. The demo password is published on bekatos.com, so
 * a demo tenant must not be able to send mail, configure outbound integrations (SMTP,
 * webhooks), start payments, store files, or take over the advertised account. Everything
 * else (tickets, users, companies, reports, AI triage, automations) works inside the tenant and is recreated nightly by scripts/demo-tenant.js.
 * Runs after SessionGuard, so req.user is already known for signed-in requests.
 */
const blocked: [RegExp, RegExp][] = [
  // Account self-service: the advertised password and mailbox stay as published.
  [/^POST$/, /^\/api\/me\/(password|verify-email\/resend)$/],
  // Outbound integrations (SMTP, Teams/Slack webhooks) and payments. Automations reach the
  // outside only through these webhooks, so they stay usable.
  [/^(POST|PUT|PATCH|DELETE)$/, /^\/api\/admin\/integrations(\/|$)/],
  [/^(POST|PUT|PATCH|DELETE)$/, /^\/api\/billing(\/|$)/],
];
const userTarget = /^\/api\/admin\/users\/(\d+)(\/delete)?$/;

@Injectable()
export class DemoGuard implements CanActivate {
  constructor(private readonly database: DatabaseService) {}
  async canActivate(context: ExecutionContext) {
    if (context.getType() !== "http") return true;
    const req = context.switchToHttp().getRequest();
    if (!req.user?.tenant_is_demo) return true;
    const method = String(req.method).toUpperCase();
    const path = String(req.originalUrl || req.url).split("?")[0];
    if (blocked.some(([m, p]) => m.test(method) && p.test(path)))
      fail(403, "not_available_in_demo");
    // Ticket files go to the shared bucket; the demo keeps text only.
    if (method !== "GET" && /multipart\/form-data/i.test(req.headers["content-type"] || ""))
      fail(403, "file_uploads_are_disabled_in_demo");
    const target = method === "POST" && path.match(userTarget);
    if (target) {
      const row = (
        await this.database.query(
          "SELECT demo_locked FROM users WHERE id=$1 AND tenant_id=$2",
          [Number(target[1]), req.user.tenant_id],
        )
      ).rows[0];
      if (row?.demo_locked) fail(403, "this_demo_account_cannot_be_changed");
    }
    return true;
  }
}
