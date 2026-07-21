# Fuente live adsb.lol con carrusel de tiles

Status: rejected (2026-07-20)

Propuesta para sortear el bloqueo de IPs de datacenter de OpenSky (evidencia triangulada 2026-07-19: worker Trigger en AWS `fetch failed` en todos los polls; ClickHouse Cloud timeout; red residencial OK): migrar la fuente live a [adsb.lol](https://adsb.lol) (sin auth, ODbL, readsb a 1 Hz, accesible desde AWS) cubriendo CONUS con 51 círculos de 250 nm en carrusel secuencial a ~0,75 req/s.

**Rechazada tras implementarla y probarla en vivo**: adsb.lol aplica un rate limit dinámico no documentado de **burst 3 + ~1 token/10 s (≈6 req/min)** por IP — medido empíricamente el 2026-07-19 — que convierte el barrido de 51 tiles en ~9 minutos e inutiliza el Livemap como radar. Alternativas evaluadas y descartadas: adsb.fi (1 req/s documentado y formato idéntico, pero licencia solo no-comercial), y las APIs de pago (AirLabs $99/mes era la única viable por cobrar por request; FR24/FlightAware/AirNav cobran por vuelo devuelto ≈ $9–17 **por barrido** CONUS ≈ $225k–720k/mes; ADSBX RapidAPI ~$3.300/mes y no comercial; Plane Finder Scale $1.400/mes).

**Decisión final: mantener OpenSky como fuente, ejecutando el worker con `trigger dev` en el homeserver de Guillermo (red residencial, entorno development).** Para un hackathon la ingesta no necesita ser infraestructura productiva; OpenSky funciona perfectamente desde IP residencial y el código endurecido (ADR-0005 + auditoría STD/SPEC) no cambia.

## Consequences

- La implementación completa del carrusel adsb (tiles + pacer + mapeo readsb + tests, ~1.400 líneas verificadas en verde) quedó aparcada en `git stash` ("adsb migration (parked)") por si el contexto cambia — p. ej. si adsb.lol concede un bucket mayor (contacto: info@adsb.lol) o si algún día se alimenta un receptor propio (desbloquea su re-api sin límites, y la futura API key).
- La ingesta depende de la disponibilidad del homeserver; aceptado para el alcance del hackathon.
- El watchdog/cadena en prod (Trigger cloud) permanece pausado: la queue `ingest-live` de prod sigue en Paused para que nada queme compute contra un OpenSky inalcanzable.
