import { GoogleAuth } from "google-auth-library";

export type OutboxTable = "mail_outbox" | "auth_mail_outbox";
export type ProcessResult = "sent" | "skipped" | "retry" | "failed" | "noop";
export type OutboxJob = { table: OutboxTable; id: number };

/** Hands a committed outbox row to whatever will deliver it. Must be safe to call twice. */
export interface MailDispatcher {
  readonly mode: "inline" | "cloud-tasks";
  dispatch(job: OutboxJob): Promise<void>;
  close?(): void;
}

export const OUTBOX_TABLES: OutboxTable[] = ["mail_outbox", "auth_mail_outbox"];

export function isOutboxJob(value: any): value is OutboxJob {
  return (
    !!value &&
    OUTBOX_TABLES.includes(value.table) &&
    Number.isSafeInteger(value.id) &&
    value.id > 0
  );
}

// Same back-off the polling worker used: 60s, 120s, 240s, 480s, capped at an hour.
export const MAX_ATTEMPTS = 5;
export function retryDelaySeconds(attempts: number) {
  return Math.min(3600, 60 * 2 ** Math.max(0, attempts - 1));
}

/**
 * Development / tests: deliver in-process right after commit. A failed attempt schedules one
 * timer for that row only (no table polling); timers are unref'd so they never hold the process.
 */
export class InlineDispatcher implements MailDispatcher {
  readonly mode = "inline" as const;
  private timers = new Set<ReturnType<typeof setTimeout>>();
  constructor(
    private readonly deliver: (job: OutboxJob) => Promise<ProcessResult>,
    private readonly delaySeconds = retryDelaySeconds,
  ) {}
  async dispatch(job: OutboxJob, attempt = 1): Promise<void> {
    const result = await this.deliver(job);
    if (result !== "retry") return;
    const timer = setTimeout(() => {
      this.timers.delete(timer);
      this.dispatch(job, attempt + 1).catch(() =>
        console.error("Inline mail retry failed"),
      );
    }, this.delaySeconds(attempt) * 1000);
    timer.unref?.();
    this.timers.add(timer);
  }
  close() {
    for (const timer of this.timers) clearTimeout(timer);
    this.timers.clear();
  }
}

export type CloudTasksConfig = {
  project: string;
  location: string;
  queue: string;
  workerUrl: string;
  serviceAccount: string;
};

export function cloudTasksConfig(env = process.env): CloudTasksConfig {
  const config = {
    project: env.MAIL_TASKS_PROJECT || env.GOOGLE_CLOUD_PROJECT || "",
    location: env.MAIL_TASKS_LOCATION || "",
    queue: env.MAIL_TASKS_QUEUE || "",
    workerUrl: env.MAIL_WORKER_URL || "",
    serviceAccount: env.MAIL_TASKS_SA || "",
  };
  const missing = Object.entries(config)
    .filter(([, v]) => !v)
    .map(([k]) => k);
  if (missing.length)
    throw Error(`MAIL_DISPATCH=cloud-tasks needs: ${missing.join(", ")}`);
  if (!config.workerUrl.startsWith("https://"))
    throw Error("MAIL_WORKER_URL must be https");
  return config;
}

/**
 * Production: one Cloud Task per outbox row. The task name is derived from the row, so a second
 * dispatch of the same row is rejected by Cloud Tasks (409) and treated as success. Cloud Tasks
 * owns retries; the worker answers 503 to ask for another attempt.
 */
export class CloudTasksDispatcher implements MailDispatcher {
  readonly mode = "cloud-tasks" as const;
  private readonly auth = new GoogleAuth({
    scopes: ["https://www.googleapis.com/auth/cloud-platform"],
  });
  constructor(private readonly config: CloudTasksConfig) {}

  static taskId(job: OutboxJob) {
    return `${job.table.replace(/_/g, "-")}-${job.id}`;
  }

  async dispatch(job: OutboxJob): Promise<void> {
    const { project, location, queue, workerUrl, serviceAccount } = this.config;
    const parent = `projects/${project}/locations/${location}/queues/${queue}`;
    const client = await this.auth.getClient();
    try {
      await client.request({
        url: `https://cloudtasks.googleapis.com/v2/${parent}/tasks`,
        method: "POST",
        data: {
          task: {
            name: `${parent}/tasks/${CloudTasksDispatcher.taskId(job)}`,
            httpRequest: {
              httpMethod: "POST",
              url: workerUrl,
              headers: { "Content-Type": "application/json" },
              body: Buffer.from(JSON.stringify(job)).toString("base64"),
              oidcToken: { serviceAccountEmail: serviceAccount, audience: workerUrl },
            },
          },
        },
      });
    } catch (error: any) {
      // ALREADY_EXISTS: this row was handed off before; nothing to do.
      if (error?.response?.status === 409) return;
      throw error;
    }
  }
}

export function createDispatcher(
  deliver: (job: OutboxJob) => Promise<ProcessResult>,
  env = process.env,
): MailDispatcher {
  const mode = env.MAIL_DISPATCH || "inline";
  if (mode === "cloud-tasks") return new CloudTasksDispatcher(cloudTasksConfig(env));
  if (mode === "inline") return new InlineDispatcher(deliver);
  throw Error(`Unknown MAIL_DISPATCH: ${mode}`);
}
