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
  // Media credencial no es "cuenta ausente": es config rota, y callarla
  // degradaría la cadencia a 90 s sin avisar (JOBS-09).
  if (clientId || clientSecret) {
    const missing = clientId ? secretKey : idKey;
    throw new Error(
      `Credencial de OpenSky incompleta: falta ${missing} (su pareja sí está definida)`,
    );
  }
  return null;
}

/**
 * Lee las cuentas de OpenSky del entorno (ADR-0005: hasta dos, en round-robin).
 * Lanza ante pares parciales; devuelve [] solo si no hay ninguna variable.
 */
export function accountsFromEnv(env: Env = process.env): OpenSkyAccount[] {
  return [
    readPair(env, "OPENSKY_CLIENT_ID", "OPENSKY_CLIENT_SECRET", "opensky-1"),
    readPair(env, "OPENSKY_CLIENT_ID_2", "OPENSKY_CLIENT_SECRET_2", "opensky-2"),
  ].filter((account): account is OpenSkyAccount => account !== null);
}
