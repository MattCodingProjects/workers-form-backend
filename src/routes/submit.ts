import { Hono, type Context } from "hono";
import { cors } from "hono/cors";
import { sendNotification } from "../email";
import { crmForwards } from "../crm";
import { detectSpam } from "../spam";
import { insertBookingIfFree, isBookingForm, validateBooking } from "../booking";
import type { Env } from "../index";

const META_FIELDS = new Set(["access_key", "botcheck", "redirect"]);

export const submitRoute = new Hono<{ Bindings: Env }>();

submitRoute.use("/submit", cors());

submitRoute.post("/submit", async (c) => {
  const contentType = c.req.header("content-type") ?? "";
  const isJson = contentType.includes("application/json");

  const fields: Record<string, string> = {};
  if (isJson) {
    const body = await c.req.json().catch(() => null);
    if (body && typeof body === "object" && !Array.isArray(body)) {
      for (const [k, v] of Object.entries(body)) {
        if (v !== null && v !== undefined) fields[k] = String(v);
      }
    }
  } else {
    const body = await c.req.parseBody().catch(() => ({}));
    for (const [k, v] of Object.entries(body)) {
      if (typeof v === "string") fields[k] = v;
    }
  }

  const wantsJson =
    isJson || (c.req.header("accept") ?? "").includes("application/json");

  const accessKey = fields.access_key;
  if (!accessKey) {
    return c.json({ success: false, message: "access_key is required" }, 400);
  }

  const form = await c.env.DB.prepare(
    "SELECT id, name, notify_email FROM forms WHERE access_key = ?"
  )
    .bind(accessKey)
    .first<{ id: number; name: string; notify_email: string }>();
  if (!form) {
    return c.json({ success: false, message: "Unknown access key" }, 404);
  }

  const payload: Record<string, string> = {};
  for (const [k, v] of Object.entries(fields)) {
    if (!META_FIELDS.has(k)) payload[k] = v;
  }
  const sourceUrl = c.req.header("referer") ?? null;

  // Spam (honeypot, links, canned repeated text) is stored but flagged, so
  // nothing is ever lost and false positives can be rescued from the
  // dashboard. It is never emailed or forwarded, and the sender still sees
  // success so bots learn nothing. A spam row never occupies a booking slot.
  const spamReason = detectSpam(fields);

  if (spamReason) {
    await c.env.DB.prepare(
      "INSERT INTO submissions (form_id, payload, source_url, is_spam, spam_reason) VALUES (?, ?, ?, 1, ?)"
    )
      .bind(form.id, JSON.stringify(payload), sourceUrl, spamReason)
      .run();
    return respondSuccess(c, wantsJson, fields.redirect);
  }

  if (isBookingForm(c.env, accessKey)) {
    // Booking forms: validate the slot and claim it atomically (src/booking.ts).
    const problem = validateBooking(payload, new Date());
    if (problem) return c.json({ success: false, message: problem }, 400);
    const claimed = await insertBookingIfFree(c.env.DB, form.id, payload, sourceUrl);
    if (!claimed) return c.json({ success: false, message: "That slot has just been taken" }, 409);
  } else {
    await c.env.DB.prepare(
      "INSERT INTO submissions (form_id, payload, source_url, is_spam, spam_reason) VALUES (?, ?, ?, 0, NULL)"
    )
      .bind(form.id, JSON.stringify(payload), sourceUrl)
      .run();
  }

  c.executionCtx.waitUntil(
    sendNotification(c.env, {
      to: form.notify_email,
      formName: form.name,
      fields: payload,
      sourceUrl,
      useOwnSubject: isBookingForm(c.env, accessKey),
    }).catch((err) => console.error("Notification email failed:", err))
  );

  for (const job of crmForwards(c.env, accessKey, payload)) {
    c.executionCtx.waitUntil(job);
  }

  return respondSuccess(c, wantsJson, fields.redirect);
});

function respondSuccess(
  c: Context<{ Bindings: Env }>,
  wantsJson: boolean,
  redirectField: string | undefined
) {
  if (wantsJson) {
    return c.json({ success: true, message: "Form submitted successfully" });
  }
  let target = "/thanks";
  if (redirectField) {
    try {
      const u = new URL(redirectField);
      if (u.protocol === "http:" || u.protocol === "https:") {
        target = u.toString();
      }
    } catch {
      // invalid redirect URLs fall back to /thanks
    }
  }
  return c.redirect(target, 303);
}
