import path from "node:path";
import {
  defineWorkersConfig,
  readD1Migrations,
} from "@cloudflare/vitest-pool-workers/config";

export default defineWorkersConfig(async () => {
  const migrations = await readD1Migrations(path.join(__dirname, "migrations"));
  return {
    test: {
      setupFiles: ["./test/apply-migrations.ts"],
      poolOptions: {
        workers: {
          wrangler: { configPath: "./wrangler.jsonc" },
          miniflare: {
            bindings: {
              TEST_MIGRATIONS: migrations,
              SESSION_SECRET: "test-session-secret",
              CRM_TOKEN: "test-crm-token",
              PARTNER_INTAKE_SECRET: "test-intake-secret",
              BOOKING_ACCESS_KEYS: "test-booking-key, test-booking-key-2",
            },
          },
        },
      },
    },
  };
});
