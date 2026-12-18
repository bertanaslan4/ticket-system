import { Body, Controller, Headers, HttpCode, Post } from "@nestjs/common";
import { OAuth2Client } from "google-auth-library";
import { Public } from "../auth/public.decorator.js";
import { fail } from "../common/domain.js";
import { MailService } from "./mail.service.js";
import { cloudTasksConfig, isOutboxJob } from "./mail-dispatcher.js";

const oauth = new OAuth2Client();

/**
 * Cloud Tasks calls this with an OIDC token minted for the configured service account. The
 * service is publicly reachable, so the token is verified here: right audience (this URL),
 * right signer, verified email. Anything else is rejected before the database is touched.
 */
export async function verifyTaskToken(
  authorization: string | undefined,
  verify = (idToken: string, audience: string) =>
    oauth.verifyIdToken({ idToken, audience }).then((t) => t.getPayload()),
) {
  const { workerUrl, serviceAccount } = cloudTasksConfig();
  const idToken = /^Bearer (.+)$/.exec(authorization || "")?.[1];
  if (!idToken) fail(401, "unauthorized");
  let payload: any;
  try {
    payload = await verify(idToken!, workerUrl);
  } catch {
    fail(401, "unauthorized");
  }
  if (!payload?.email_verified || payload.email !== serviceAccount)
    fail(401, "unauthorized");
}

@Controller("internal/mail")
export class MailWorkerController {
  constructor(private readonly mail: MailService) {}

  @Public()
  @Post("dispatch")
  @HttpCode(200)
  async dispatch(
    @Headers("authorization") authorization: string | undefined,
    @Body() body: any,
  ) {
    // Only exists when Cloud Tasks delivers mail; inline mode never exposes it.
    if (process.env.MAIL_DISPATCH !== "cloud-tasks") fail(404, "not_found");
    await verifyTaskToken(authorization);
    if (!isOutboxJob(body)) fail(400, "invalid_selection");
    const result = await this.mail.processOne(body);
    // 503 asks Cloud Tasks for another attempt with its back-off; everything else is final.
    if (result === "retry") fail(503, "mail_delivery_retry");
    return { ok: true, result };
  }
}
