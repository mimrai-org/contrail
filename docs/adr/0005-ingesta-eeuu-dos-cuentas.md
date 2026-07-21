# Ingesta sobre EEUU con dos cuentas de OpenSky en round-robin

Status: accepted (enmendado 2026-07-21: cadencia 45 s → 60 s)

La Bounding Box pasa de España a EEUU continental (CONUS: lat 24.4–49.4, lon −125–−66.9 ≈ 1.450 sq°). Por encima de 400 sq° el coste de `/states/all` es plano — 4 créditos/llamada, igual que global — así que el área grande sale "gratis" respecto a media España. Para subir la cadencia se usan **dos cuentas de OpenSky alternadas** (token manager por cuenta, round-robin por llamada): 8.000 créditos/día combinados → cadencia de 45 s = 1.920 llamadas/día = 3.840 créditos por cuenta, con margen.

## Enmienda 2026-07-21: cadencia base 60 s, degradada 120 s

Los 3.840 créditos/cuenta/día de la cadencia de 45 s no dejaban margen real: cualquier llamada extra (retry de 5xx, refresh de token, re-poll tras 401) desborda los 4.000, y el 2026-07-21 a las 07:47 UTC ambas cuentas recibieron 429 con `Retry-After` de ~3 h, dejando la ingesta en pausa hasta las ~11:00 UTC. La cadencia base pasa a **60 s** (1.440 llamadas/día = 2.880 créditos por cuenta, ~28 % de margen) y la degradada con una sola cuenta a **120 s** (2.880 créditos, mismo margen — con 90 s una sola cuenta gastaba 3.840 y reproducía el problema). Las ventanas de lectura derivadas escalan igual: "live" garantizado ≥1 poll pasa de 90 s a 120 s, y el lookback por defecto de `queryLivePlanes` (2× la degradada, STD-06) de 180 s a 240 s.

## Consequences

- **Riesgo asumido y documentado:** dos cuentas para duplicar cuota gratuita va contra el espíritu del fair use de OpenSky (asociación sin ánimo de lucro); existe riesgo de bloqueo a mitad de hackathon. Mitigación: el job degrada con gracia a una sola cuenta (cadencia 90 s) si una credencial recibe 429/403 sostenidos, monitorizando `X-Rate-Limit-Remaining` por cuenta.
- Volumen estimado: ~4–7k aeronaves por poll en horario diurno de EEUU → ~8–12M filas/día. Trivial para ClickHouse; sin TTL.
- El cron de Trigger tiene mínimo 1 min: la cadencia de 45 s se implementa con el patrón de task en loop con `wait.for({ seconds: 45 })`.
- Env vars: `OPENSKY_CLIENT_ID` / `OPENSKY_CLIENT_SECRET` y `OPENSKY_CLIENT_ID_2` / `OPENSKY_CLIENT_SECRET_2`.
- Pasar a global es cambiar (o quitar) el bbox — mismo coste en créditos, más storage.
