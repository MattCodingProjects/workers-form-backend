import type { Env } from "./index";

/**
 * Slot booking rules for forms listed in BOOKING_ACCESS_KEYS (the Keelson
 * "Book a free call" panel). Times are South African wall-clock time
 * (UTC+2 all year, no DST). Slots: Mon-Fri, 09:00-19:30 every 30 minutes,
 * at least 2 hours ahead, at most 31 days ahead.
 */

export const FIRST_SLOT_MIN = 9 * 60;
export const LAST_SLOT_MIN = 19 * 60 + 30;
export const SLOT_STEP_MIN = 30;
export const MIN_LEAD_MS = 2 * 60 * 60 * 1000;
export const MAX_AHEAD_MS = 31 * 24 * 60 * 60 * 1000;
const SAST_OFFSET_MS = 2 * 60 * 60 * 1000;

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

type KeysEnv = Pick<Env, "BOOKING_ACCESS_KEYS">;

export function bookingKeys(env: KeysEnv): Set<string> {
  return new Set(
    (env.BOOKING_ACCESS_KEYS ?? "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
  );
}

export function isBookingForm(env: KeysEnv, accessKey: string): boolean {
  return bookingKeys(env).has(accessKey);
}

/** UTC instant of a SAST date + time, or null if either is malformed. */
export function slotInstant(date: string, time: string): Date | null {
  const d = DATE_RE.exec(date);
  const t = TIME_RE.exec(time);
  if (!d || !t) return null;
  const y = Number(d[1]), mo = Number(d[2]), da = Number(d[3]);
  const day = new Date(Date.UTC(y, mo - 1, da));
  if (day.getUTCFullYear() !== y || day.getUTCMonth() !== mo - 1 || day.getUTCDate() !== da) {
    return null;
  }
  return new Date(Date.UTC(y, mo - 1, da, Number(t[1]), Number(t[2])) - SAST_OFFSET_MS);
}

export function validateSlot(
  date: string | undefined,
  time: string | undefined,
  now: Date
): string | null {
  const at = slotInstant(date ?? "", time ?? "");
  if (!at || !date || !time) return "Invalid date or time";
  const [y, mo, da] = date.split("-").map(Number);
  const dow = new Date(Date.UTC(y, mo - 1, da)).getUTCDay();
  if (dow === 0 || dow === 6) return "Bookings are on weekdays only";
  const [h, m] = time.split(":").map(Number);
  const mins = h * 60 + m;
  if (mins < FIRST_SLOT_MIN || mins > LAST_SLOT_MIN || mins % SLOT_STEP_MIN !== 0) {
    return "That time is outside booking hours";
  }
  const ahead = at.getTime() - now.getTime();
  if (ahead < MIN_LEAD_MS) return "That slot is too soon";
  if (ahead > MAX_AHEAD_MS) return "That slot is too far ahead";
  return null;
}

export function validateBooking(fields: Record<string, string>, now: Date): string | null {
  const slot = validateSlot(fields.date, fields.time, now);
  if (slot) return slot;
  if (!fields.name?.trim()) return "Name is required";
  if (!EMAIL_RE.test(fields.email?.trim() ?? "")) return "A valid email is required";
  if ((fields.phone ?? "").replace(/\D/g, "").length < 9) return "A valid phone number is required";
  return null;
}

/** Taken HH:MM times for one day of a booking form (spam rows never count). */
export async function takenSlots(db: D1Database, formId: number, date: string): Promise<string[]> {
  const { results } = await db
    .prepare(
      "SELECT json_extract(payload, '$.time') AS time FROM submissions " +
        "WHERE form_id = ? AND is_spam = 0 AND json_extract(payload, '$.date') = ? ORDER BY time"
    )
    .bind(formId, date)
    .all<{ time: string | null }>();
  return results.map((r) => r.time).filter((t): t is string => !!t);
}

/**
 * Stores a booking only if its date+time is still free, in ONE statement so
 * two simultaneous requests cannot both win. Returns false when taken.
 */
export async function insertBookingIfFree(
  db: D1Database,
  formId: number,
  payload: Record<string, string>,
  sourceUrl: string | null
): Promise<boolean> {
  const res = await db
    .prepare(
      "INSERT INTO submissions (form_id, payload, source_url, is_spam, spam_reason) " +
        "SELECT ?, ?, ?, 0, NULL WHERE NOT EXISTS (" +
        "SELECT 1 FROM submissions WHERE form_id = ? AND is_spam = 0 " +
        "AND json_extract(payload, '$.date') = ? AND json_extract(payload, '$.time') = ?)"
    )
    .bind(formId, JSON.stringify(payload), sourceUrl, formId, payload.date, payload.time)
    .run();
  return (res.meta.changes ?? 0) > 0;
}
