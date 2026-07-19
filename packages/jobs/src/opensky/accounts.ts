import type { OpenSkyAccount } from "./token-manager";

/**
 * Lee las cuentas de OpenSky del entorno (ADR-0005: hasta dos, en round-robin).
 * Una cuenta solo cuenta si están las dos mitades de la credencial.
 */
export function accountsFromEnv(
  env: Record<string, string | undefined> = process.env,
): OpenSkyAccount[] {
  const accounts: OpenSkyAccount[] = [];
  if (env.OPENSKY_CLIENT_ID && env.OPENSKY_CLIENT_SECRET) {
    accounts.push({
      label: "opensky-1",
      clientId: env.OPENSKY_CLIENT_ID,
      clientSecret: env.OPENSKY_CLIENT_SECRET,
    });
  }
  if (env.OPENSKY_CLIENT_ID_2 && env.OPENSKY_CLIENT_SECRET_2) {
    accounts.push({
      label: "opensky-2",
      clientId: env.OPENSKY_CLIENT_ID_2,
      clientSecret: env.OPENSKY_CLIENT_SECRET_2,
    });
  }
  return accounts;
}
