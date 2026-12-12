import type { Env } from "./index";

/**
 * Per-business CRM forwards. Each is gated on the submitting form's access key
 * matching a configured var, and only runs when the matching secret is set.
 * Callers run these inside waitUntil with their own .catch so a CRM outage can
 * never affect storage or the notification email.
 */

const GREYLINE_CRM_URL = "https://crm.example.com/api/enquiries";
const PARTNER_CRM_URL = "https://crm.partner.example/api/leads/intake";

export function buildGreylineEnquiry(
  payload: Record<string, string>
): Record<string, string> {
  const name =
    [payload.firstName, payload.lastName].filter(Boolean).join(" ") ||
    "Website enquiry";
  const message = [
    payload.message || "(no message)",
    payload.industry ? "Industry: " + payload.industry : "",
  ]
    .filter(Boolean)
    .join("\n");
  const body: Record<string, string> = {
    name,
    message,
    source: ["website", "google"].includes(payload.source)
      ? payload.source
      : "website",
  };
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(payload.email || ""))
    body.email = payload.email;
  if (/^[+0-9()\-\s]{6,32}$/.test(payload.phone || ""))
    body.phone = payload.phone;
  if (payload.company) body.company = payload.company;
  if (payload.teamSize) body.teamSize = payload.teamSize;
  if (payload.campaign) body.campaign = payload.campaign;
  if (payload.gclid) body.gclid = String(payload.gclid).slice(0, 255);
  return body;
}

export function buildPartnerLead(
  payload: Record<string, string>
): Record<string, string | undefined> {
  // The CRM's intake schema rejects the whole lead on a malformed email
  // (zod .email()); drop the field instead so a typo never loses an enquiry.
  const email = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(payload.email?.trim() || "")
    ? payload.email.trim()
    : undefined;
  return {
    name: payload.name,
    email,
    phone: payload.phone,
    dates: payload.dates,
    service: payload.service,
    pets: payload.pets,
    pettype: payload.pettype,
    enquiry: payload.enquiry || payload.message,
    source: "website",
  };
}

export async function forwardGreyline(
  env: Env,
  payload: Record<string, string>
): Promise<void> {
  const res = await fetch(GREYLINE_CRM_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: "Bearer " + env.CRM_TOKEN,
    },
    body: JSON.stringify(buildGreylineEnquiry(payload)),
  });
  if (!res.ok)
    console.error("CRM forward failed:", res.status, await res.text());
}

export async function forwardPartner(
  env: Env,
  payload: Record<string, string>
): Promise<void> {
  const res = await fetch(PARTNER_CRM_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-intake-secret": env.PARTNER_INTAKE_SECRET as string,
    },
    body: JSON.stringify(buildPartnerLead(payload)),
  });
  if (!res.ok)
    console.error(
      "Partner CRM forward failed:",
      res.status,
      await res.text()
    );
}

/** Returns the CRM forward promises that apply to this access key (0, 1 each). */
export function crmForwards(
  env: Env,
  accessKey: string,
  payload: Record<string, string>
): Promise<void>[] {
  const jobs: Promise<void>[] = [];
  if (env.CRM_TOKEN && accessKey === env.CRM_ACCESS_KEY) {
    jobs.push(
      forwardGreyline(env, payload).catch((err) =>
        console.error("CRM forward error:", err)
      )
    );
  }
  if (env.PARTNER_INTAKE_SECRET && accessKey === env.PARTNER_ACCESS_KEY) {
    jobs.push(
      forwardPartner(env, payload).catch((err) =>
        console.error("Partner CRM forward error:", err)
      )
    );
  }
  return jobs;
}
