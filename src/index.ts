import { Hono } from "hono";
import { authRoutes } from "./routes/auth";
import { formsRoutes } from "./routes/forms";
import { submitRoute } from "./routes/submit";
import { slotsRoute } from "./routes/slots";
import { submissionsRoutes } from "./routes/submissions";

export type Env = {
  DB: D1Database;
  SESSION_SECRET: string;
  SMTP_USER?: string;
  SMTP_PASS?: string;
  // CRM forwards (see src/crm.ts). *_ACCESS_KEY are vars in wrangler.jsonc;
  // CRM_TOKEN / PARTNER_INTAKE_SECRET are secrets.
  CRM_ACCESS_KEY?: string;
  CRM_TOKEN?: string;
  PARTNER_ACCESS_KEY?: string;
  PARTNER_INTAKE_SECRET?: string;
  // Comma-separated access keys of forms that take slot bookings (src/booking.ts).
  BOOKING_ACCESS_KEYS?: string;
};

const app = new Hono<{ Bindings: Env }>();

app.get("/api/health", (c) => c.json({ ok: true }));
app.route("/api", authRoutes);
app.route("/api/forms", formsRoutes);
app.route("/api", submitRoute);
app.route("/api", slotsRoute);
app.route("/api", submissionsRoutes);

export default app;
