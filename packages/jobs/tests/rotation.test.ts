import { describe, expect, test } from "bun:test";
import { AccountRotation } from "../src/opensky/rotation";

const MIN = 60_000;

function healthyRotation(accounts = 2): AccountRotation {
  return new AccountRotation({ accountCount: accounts });
}

describe("AccountRotation", () => {
  test("alterna las cuentas en round-robin con cadencia base 45 s", () => {
    const rotation = healthyRotation();
    expect(rotation.next(0)).toBe(0);
    expect(rotation.next(0)).toBe(1);
    expect(rotation.next(0)).toBe(0);
    expect(rotation.next(0)).toBe(1);
    expect(rotation.cadenceSeconds(0)).toBe(45);
  });

  test("un 429 con Retry-After aparta esa cuenta y degrada a 90 s", () => {
    const rotation = healthyRotation();
    rotation.report(1, { kind: "rate_limited", retryAfterS: 300 }, 0);

    expect(rotation.next(0)).toBe(0);
    expect(rotation.next(0)).toBe(0);
    expect(rotation.cadenceSeconds(0)).toBe(90);

    // pasado el Retry-After vuelve al round-robin completo
    const later = 301_000;
    expect(rotation.cadenceSeconds(later)).toBe(45);
    const picks = [rotation.next(later), rotation.next(later)];
    expect(picks.sort()).toEqual([0, 1]);
  });

  test("fallos 403 sostenidos deshabilitan la cuenta un rato largo", () => {
    const rotation = healthyRotation();
    rotation.report(0, { kind: "forbidden" }, 0);
    rotation.report(0, { kind: "forbidden" }, 0);
    // por debajo del umbral la cuenta sigue en la rotación
    expect(new Set([rotation.next(0), rotation.next(0)])).toEqual(
      new Set([0, 1]),
    );

    rotation.report(0, { kind: "forbidden" }, 0);
    // umbral (3) alcanzado → fuera 15 min
    expect(rotation.next(0)).toBe(1);
    expect(rotation.next(14 * MIN)).toBe(1);
    expect(rotation.cadenceSeconds(14 * MIN)).toBe(90);
    expect(rotation.cadenceSeconds(16 * MIN)).toBe(45);
  });

  test("un poll ok resetea el contador de fallos de la cuenta", () => {
    const rotation = healthyRotation();
    rotation.report(0, { kind: "forbidden" }, 0);
    rotation.report(0, { kind: "forbidden" }, 0);
    rotation.report(0, { kind: "ok" }, 0);
    rotation.report(0, { kind: "forbidden" }, 0);
    rotation.report(0, { kind: "forbidden" }, 0);
    // sin el reset esto habría sido el 4º/5º fallo consecutivo
    expect(new Set([rotation.next(0), rotation.next(0)])).toEqual(
      new Set([0, 1]),
    );
  });

  test("sin cuentas disponibles: next() null y cadencia hasta la primera reactivación", () => {
    const rotation = healthyRotation();
    rotation.report(0, { kind: "rate_limited", retryAfterS: 600 }, 0);
    rotation.report(1, { kind: "rate_limited", retryAfterS: 300 }, 0);

    expect(rotation.next(0)).toBeNull();
    expect(rotation.cadenceSeconds(0)).toBe(300);
  });

  test("la espera sin cuentas nunca baja de la cadencia degradada", () => {
    const rotation = healthyRotation();
    rotation.report(0, { kind: "rate_limited", retryAfterS: 30 }, 0);
    rotation.report(1, { kind: "rate_limited", retryAfterS: 10 }, 0);

    expect(rotation.cadenceSeconds(0)).toBe(90);
  });

  test("con una sola cuenta configurada la cadencia es la degradada", () => {
    const rotation = healthyRotation(1);
    expect(rotation.next(0)).toBe(0);
    expect(rotation.cadenceSeconds(0)).toBe(90);
  });

  test("el estado sobrevive al límite de run: 429 restaurado sigue vigente (JOBS-04)", () => {
    const rotation = healthyRotation();
    rotation.next(0); // round-robin en 1
    rotation.report(1, { kind: "rate_limited", retryAfterS: 600 }, 0);

    const restored = new AccountRotation({ accountCount: 2 }, rotation.snapshot());
    // la cuenta 1 sigue apartada en el run sucesor
    expect(restored.next(100_000)).toBe(0);
    expect(restored.next(100_000)).toBe(0);
    expect(restored.cadenceSeconds(100_000)).toBe(90);
    // y vuelve cuando el Retry-After original expira
    expect(restored.cadenceSeconds(601_000)).toBe(45);
  });

  test("el round-robin continúa donde quedó tras restaurar", () => {
    const rotation = healthyRotation();
    expect(rotation.next(0)).toBe(0);

    const restored = new AccountRotation({ accountCount: 2 }, rotation.snapshot());
    expect(restored.next(0)).toBe(1);
    expect(restored.next(0)).toBe(0);
  });

  test("un snapshot con número distinto de cuentas se ignora", () => {
    const rotation = healthyRotation();
    rotation.report(0, { kind: "rate_limited", retryAfterS: 600 }, 0);

    const restored = new AccountRotation(
      { accountCount: 1 },
      rotation.snapshot(),
    );
    expect(restored.next(0)).toBe(0);
  });

  test("un 429 sin Retry-After usa el fallback conservador", () => {
    const rotation = healthyRotation();
    rotation.report(1, { kind: "rate_limited", retryAfterS: null }, 0);
    // 15 min después sigue fuera (fallback 30 min)
    expect(rotation.next(15 * MIN)).toBe(0);
    expect(rotation.next(15 * MIN)).toBe(0);
    // 31 min después ya volvió
    const later = 31 * MIN;
    const picks = [rotation.next(later), rotation.next(later)];
    expect(picks.sort()).toEqual([0, 1]);
  });
});
