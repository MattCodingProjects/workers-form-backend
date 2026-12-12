import { Hono } from "hono";
import { cors } from "hono/cors";
import { isBookingForm, takenSlots } from "../booking";
import type { Env } from "../index";

export const slotsRoute = new Hono<{ Bindings: Env }>();

slotsRoute.use("/slots", cors());

slotsRoute.get("/slots", async (c) => {
  c.header("cache-control", "no-store");
  const key = c.req.query("access_key") ?? "";
  const date = c.req.query("date") ?? "";
  if (!key || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return c.json({ success: false, message: "access_key and date (YYYY-MM-DD) are required" }, 400);
  }
  if (!isBookingForm(c.env, key)) {
    return c.json({ success: false, message: "Unknown booking form" }, 404);
  }
  const form = await c.env.DB.prepare("SELECT id FROM forms WHERE access_key = ?")
    .bind(key)
    .first<{ id: number }>();
  if (!form) return c.json({ success: false, message: "Unknown booking form" }, 404);
  return c.json({ taken: await takenSlots(c.env.DB, form.id, date) });
});
