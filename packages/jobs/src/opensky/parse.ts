import { z } from "zod";
import type { RawStateVector } from "./map-states";

/** A 200 with an unexpected body (proxy page, HTML, missing fields) is an
 * observable protocol failure, never a successful "empty" poll (JOBS-07). */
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
      `Malformed /states/all response: ${result.error.message}`,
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
      `Malformed OAuth2 token response: ${result.error.message}`,
    );
  }
  return {
    accessToken: result.data.access_token,
    expiresInS: result.data.expires_in,
  };
}
