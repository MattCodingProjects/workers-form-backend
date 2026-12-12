/**
 * Spam detection for public submissions. Returns a short reason string when
 * the submission looks automated, or null when it looks like a real person.
 *
 * Rules are deliberately generic (no per-site config) and were chosen against
 * the real Acme Dental spam corpus, where each rule alone separated all bot
 * submissions from all human ones:
 *  - honeypot: the hidden `botcheck` field was filled in.
 *  - link: any field contains a URL or link markup. Real enquiries never do.
 *  - repeated-text: the same long text pasted into 3+ fields. Bots fill every
 *    textarea with one canned blurb; people write different things in each.
 */

const LINK_RE = /https?:\/\/|(^|[\s(])www\.|<a\s|\[url[=\]]/i;
const REPEAT_MIN_LEN = 30;
const REPEAT_MIN_FIELDS = 3;

export function detectSpam(fields: Record<string, string>): string | null {
  if (fields.botcheck) return "honeypot";

  const counts = new Map<string, number>();
  for (const value of Object.values(fields)) {
    if (LINK_RE.test(value)) return "link";
    const trimmed = value.trim();
    if (trimmed.length >= REPEAT_MIN_LEN) {
      const n = (counts.get(trimmed) ?? 0) + 1;
      if (n >= REPEAT_MIN_FIELDS) return "repeated-text";
      counts.set(trimmed, n);
    }
  }
  return null;
}
