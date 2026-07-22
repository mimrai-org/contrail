import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";

import * as schema from "./schema";

export type ChatDb = ReturnType<typeof createDb>;

function createDb() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set (@repo/chat-store)");
  // prepare: false keeps us safe behind transaction-mode poolers.
  const sql = postgres(url, { max: 5, prepare: false });
  return drizzle(sql, { schema });
}

let db: ChatDb | undefined;

/** Lazy singleton so importing the package never requires env at build time. */
export function getChatDb(): ChatDb {
  db ??= createDb();
  return db;
}
