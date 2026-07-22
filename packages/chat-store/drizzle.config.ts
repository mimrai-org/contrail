import { defineConfig } from "drizzle-kit";

export default defineConfig({
  schema: "./src/schema.ts",
  dialect: "postgresql",
  dbCredentials: {
    // Bun loads .env automatically for `bun run push` in this package.
    url: process.env.DATABASE_URL!,
  },
});
