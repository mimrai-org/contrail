import { createClient, type ClickHouseClient } from "@clickhouse/client";

export interface DbClientOptions {
  /** Milliseconds; raise it for long operations like the seed (INSERT ... FROM url()). */
  request_timeout?: number;
}

function requiredEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Missing required env var ${name} (see packages/db/.env.example)`);
  }
  return value;
}

export function createDbClient(options: DbClientOptions = {}): ClickHouseClient {
  return createClient({
    url: requiredEnv("CLICKHOUSE_URL"),
    // When unset, the credentials embedded in CLICKHOUSE_URL take over.
    ...(process.env.CLICKHOUSE_USER ? { username: process.env.CLICKHOUSE_USER } : {}),
    ...(process.env.CLICKHOUSE_PASSWORD
      ? { password: process.env.CLICKHOUSE_PASSWORD }
      : {}),
    application: "contrail",
    ...(options.request_timeout ? { request_timeout: options.request_timeout } : {}),
  });
}

let singleton: ClickHouseClient | undefined;

export function clickhouse(): ClickHouseClient {
  singleton ??= createDbClient();
  return singleton;
}

export async function closeClickHouse(): Promise<void> {
  if (singleton) {
    await singleton.close();
    singleton = undefined;
  }
}
