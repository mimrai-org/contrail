import type { OpenSkyAccount } from "./token-manager";

type Env = Record<string, string | undefined>;

function readPair(
  env: Env,
  idKey: string,
  secretKey: string,
  label: string,
): OpenSkyAccount | null {
  const clientId = env[idKey];
  const clientSecret = env[secretKey];
  if (clientId && clientSecret) return { label, clientId, clientSecret };
  // Half a credential is not "no account": it is broken config, and staying
  // silent would degrade the cadence to 90 s without warning (JOBS-09).
  if (clientId || clientSecret) {
    const missing = clientId ? secretKey : idKey;
    throw new Error(
      `Incomplete OpenSky credential: ${missing} is missing (its counterpart is set)`,
    );
  }
  return null;
}

/**
 * Reads the OpenSky accounts from the environment (ADR-0005: up to two, in
 * round-robin). Throws on partial pairs; returns [] only when no variable
 * is set at all.
 */
export function accountsFromEnv(env: Env = process.env): OpenSkyAccount[] {
  return [
    readPair(env, "OPENSKY_CLIENT_ID", "OPENSKY_CLIENT_SECRET", "opensky-1"),
    readPair(env, "OPENSKY_CLIENT_ID_2", "OPENSKY_CLIENT_SECRET_2", "opensky-2"),
  ].filter((account): account is OpenSkyAccount => account !== null);
}
