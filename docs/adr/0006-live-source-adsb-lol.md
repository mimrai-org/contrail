# Live source adsb.lol with a tile carousel

Status: rejected (2026-07-20)

Proposal to get around OpenSky's datacenter-IP blocking (evidence triangulated 2026-07-19: Trigger worker on AWS `fetch failed` on every poll; ClickHouse Cloud timeout; residential network OK): migrate the live source to [adsb.lol](https://adsb.lol) (no auth, ODbL, readsb at 1 Hz, reachable from AWS), covering CONUS with 51 circles of 250 nm in a sequential carousel at ~0.75 req/s.

**Rejected after implementing and testing it live**: adsb.lol applies an undocumented dynamic rate limit of **burst 3 + ~1 token/10 s (≈6 req/min)** per IP — measured empirically on 2026-07-19 — which turns the 51-tile sweep into ~9 minutes and makes the Livemap useless as radar. Alternatives evaluated and discarded: adsb.fi (documented 1 req/s and identical format, but non-commercial-only license), and the paid APIs (AirLabs at $99/month was the only viable one because it charges per request; FR24/FlightAware/AirNav charge per returned flight ≈ $9–17 **per CONUS sweep** ≈ $225k–720k/month; ADSBX RapidAPI ~$3,300/month and non-commercial; Plane Finder Scale $1,400/month).

**Final decision: keep OpenSky as the source, running the worker with `trigger dev` on Guillermo's homeserver (residential network, development environment).** For a hackathon, ingestion doesn't need to be production infrastructure; OpenSky works perfectly from a residential IP and the hardened code (ADR-0005 + STD/SPEC audit) doesn't change.

## Consequences

- The complete adsb carousel implementation (tiles + pacer + readsb mapping + tests, ~1,400 verified-green lines) was parked in `git stash` ("adsb migration (parked)") in case the context changes — e.g. if adsb.lol grants a bigger bucket (contact: info@adsb.lol) or if a self-hosted receiver is ever fed (which unlocks their unlimited re-api, and the future API key).
- Ingestion depends on the homeserver's availability; accepted for the hackathon scope.
- The prod watchdog/chain (Trigger cloud) stays paused: the prod `ingest-live` queue remains Paused so nothing burns compute against an unreachable OpenSky.
