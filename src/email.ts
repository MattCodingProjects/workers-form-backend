import { WorkerMailer } from "worker-mailer";
import type { Env } from "./index";

/**
 * Email subject. Only booking forms (useOwnSubject) use the posted `subject`
 * field; every other form keeps `New submission: <form name>`.
 */
export function buildSubject(formName: string, fields: Record<string, string>, useOwnSubject: boolean): string {
  if (!useOwnSubject) return `New submission: ${formName}`;
  const own = (fields.subject ?? "").replace(/[\r\n]+/g, " ").trim();
  return own ? own.slice(0, 150) : `New submission: ${formName}`;
}

export async function sendNotification(
  env: Env,
  opts: {
    to: string;
    formName: string;
    fields: Record<string, string>;
    sourceUrl: string | null;
    useOwnSubject?: boolean;
  }
): Promise<void> {
  if (!env.SMTP_USER || !env.SMTP_PASS) {
    console.log("SMTP not configured; skipping notification email");
    return;
  }
  const mailer = await WorkerMailer.connect({
    host: "smtp.gmail.com",
    port: 587,
    secure: false,
    startTls: true,
    authType: "plain",
    credentials: { username: env.SMTP_USER, password: env.SMTP_PASS },
  });
  try {
    const lines = Object.entries(opts.fields)
      .map(([k, v]) => `${k}: ${v}`)
      .join("\n");
    const replyTo = opts.fields.email?.includes("@")
      ? opts.fields.email
      : undefined;
    await mailer.send({
      from: { name: "Form Submit", email: env.SMTP_USER },
      to: opts.to,
      ...(replyTo ? { reply: replyTo } : {}),
      subject: buildSubject(opts.formName, opts.fields, opts.useOwnSubject ?? false),
      text:
        `You received a new submission for "${opts.formName}".\n\n` +
        `${lines}\n\n` +
        (opts.sourceUrl ? `Submitted from: ${opts.sourceUrl}\n` : ""),
    });
  } finally {
    await mailer.close();
  }
}
