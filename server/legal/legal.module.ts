import { Module, Controller, Get, Post, Body, Req, HttpCode, UseGuards, Injectable } from "@nestjs/common";
import { DatabaseService } from "../database/database.service.js";
import { AdminGuard } from "../auth/admin.guard.js";
import { Public } from "../auth/public.decorator.js";
import { fail } from "../common/domain.js";
import {
  latestDocumentsSql,
  marketingAccepted,
  pendingLegal,
  recordConsents,
  requestMeta,
} from "./consents.js";

@Injectable()
export class LegalService {
  constructor(private readonly db: DatabaseService) {}

  async documents() {
    return (await this.db.query(latestDocumentsSql)).rows;
  }

  async mine(user: any) {
    const history = (
      await this.db.query(
        `SELECT c.id, d.kind, d.version, d.title, d.url, d.required, c.accepted_at, c.withdrawn_at
         FROM user_consents c JOIN legal_documents d ON d.id=c.document_id
         WHERE c.user_id=$1 ORDER BY c.accepted_at DESC, c.id DESC`,
        [user.id],
      )
    ).rows;
    return {
      pending: await pendingLegal(this.db, user.id),
      marketing: await marketingAccepted(this.db, user.id),
      history,
    };
  }

  /**
   * accept: document kinds to accept (latest versions). marketing: true/false toggles the
   * optional consent; false records the withdrawal time instead of deleting the row.
   * Required documents cannot be withdrawn here; closing the account is the way out.
   */
  async update(user: any, body: any, req: any) {
    const accept = Array.isArray(body?.accept) ? body.accept.map(String) : [];
    const allowed = ["terms", "privacy", "kvkk", "marketing"];
    if (accept.some((k: string) => !allowed.includes(k))) fail(400, "invalid_selection");
    if (body?.marketing !== undefined && typeof body.marketing !== "boolean")
      fail(400, "invalid_selection");
    await this.db.transaction(async (tx) => {
      const kinds = [...accept];
      if (body?.marketing === true && !kinds.includes("marketing")) kinds.push("marketing");
      await recordConsents(tx, user.id, kinds, requestMeta(req));
      if (body?.marketing === false)
        await tx.query(
          `UPDATE user_consents c SET withdrawn_at=now() FROM legal_documents d
           WHERE d.id=c.document_id AND d.kind='marketing' AND c.user_id=$1 AND c.withdrawn_at IS NULL`,
          [user.id],
        );
    });
    return this.mine(user);
  }

  /** Tenant super admins see their workspace; RLS limits the rows to that tenant. */
  async adminList(user: any) {
    return (
      await this.db.query(
        `SELECT c.id, u.name user_name, u.email, o.name org_name, d.kind, d.version, d.title,
                c.accepted_at, c.withdrawn_at, c.ip
         FROM user_consents c
         JOIN users u ON u.id=c.user_id
         JOIN organizations o ON o.id=u.org_id
         JOIN legal_documents d ON d.id=c.document_id
         WHERE c.tenant_id=$1
         ORDER BY c.accepted_at DESC, c.id DESC LIMIT 500`,
        [user.tenant_id || 1],
      )
    ).rows;
  }
}

@Controller()
class LegalController {
  constructor(private readonly service: LegalService) {}
  @Public()
  @Get("public/legal")
  documents() {
    return this.service.documents();
  }
  @Get("me/consents")
  mine(@Req() req: any) {
    return this.service.mine(req.user);
  }
  @Post("me/consents")
  @HttpCode(200)
  update(@Req() req: any, @Body() body: any) {
    return this.service.update(req.user, body || {}, req);
  }
  @Get("admin/consents")
  @UseGuards(AdminGuard)
  adminList(@Req() req: any) {
    return this.service.adminList(req.user);
  }
}

@Module({ controllers: [LegalController], providers: [LegalService] })
export class LegalModule {}
