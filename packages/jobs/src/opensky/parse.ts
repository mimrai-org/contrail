import { z } from "zod";
import type { RawStateVector } from "./map-states";

/** Un 200 con cuerpo inesperado (proxy, HTML, campos ausentes) es un fallo
 * observable del protocolo, nunca un poll "vacío" exitoso (JOBS-07). */
export class ProtocolError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ProtocolError";
  }
}

const statesBodySchema = z.object({
  time: z.number().int().positive().finite(),
  states: z.array(z.array(z.unknown())).nullable(),
});

const tokenBodySchema = z.object({
  access_token: z.string().min(1),
  expires_in: z.number().positive().finite(),
});

export interface StatesBody {
  time: number;
  states: RawStateVector[] | null;
}

export function parseStatesBody(body: unknown): StatesBody {
  const result = statesBodySchema.safeParse(body);
  if (!result.success) {
    throw new ProtocolError(
      `Respuesta de /states/all malformada: ${result.error.message}`,
    );
  }
  return result.data;
}

export interface TokenBody {
  accessToken: string;
  expiresInS: number;
}

export function parseTokenBody(body: unknown): TokenBody {
  const result = tokenBodySchema.safeParse(body);
  if (!result.success) {
    throw new ProtocolError(
      `Respuesta del token OAuth2 malformada: ${result.error.message}`,
    );
  }
  return {
    accessToken: result.data.access_token,
    expiresInS: result.data.expires_in,
  };
}
