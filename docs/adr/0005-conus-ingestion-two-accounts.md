# CONUS ingestion with two OpenSky accounts in round-robin

Status: accepted (amended 2026-07-21: cadence 45 s → 60 s)

The Bounding Box moves from Spain to the continental US (CONUS: lat 24.4–49.4, lon −125–−66.9 ≈ 1,450 sq°). Above 400 sq° the cost of `/states/all` is flat — 4 credits/call, same as global — so the large area comes "free" relative to half of Spain. To raise the cadence, **two alternating OpenSky accounts** are used (token manager per account, round-robin per call): 8,000 combined credits/day → 45 s cadence = 1,920 calls/day = 3,840 credits per account, with headroom.

## Amendment 2026-07-21: base cadence 60 s, degraded 120 s

The 3,840 credits/account/day of the 45 s cadence left no real headroom: any extra call (5xx retry, token refresh, re-poll after 401) overflows the 4,000, and on 2026-07-21 at 07:47 UTC both accounts received 429s with a ~3 h `Retry-After`, pausing ingestion until ~11:00 UTC. The base cadence becomes **60 s** (1,440 calls/day = 2,880 credits per account, ~28% headroom) and the single-account degraded cadence **120 s** (2,880 credits, same headroom — at 90 s a single account spent 3,840 and reproduced the problem). The derived read windows scale accordingly: guaranteed-≥1-poll "live" goes from 90 s to 120 s, and `queryLivePlanes`' default lookback (2× the degraded cadence, STD-06) from 180 s to 240 s.

## Consequences

- **Assumed and documented risk:** two accounts to double the free quota goes against the spirit of OpenSky's fair use (a non-profit association); there is a risk of being blocked mid-hackathon. Mitigation: the job degrades gracefully to a single account (90 s cadence) if one credential receives sustained 429/403s, monitoring `X-Rate-Limit-Remaining` per account.
- Estimated volume: ~4–7k aircraft per poll during US daytime → ~8–12M rows/day. Trivial for ClickHouse; no TTL.
- Trigger's cron has a 1-minute minimum: the 45 s cadence is implemented with the looping-task pattern using `wait.for({ seconds: 45 })`.
- Env vars: `OPENSKY_CLIENT_ID` / `OPENSKY_CLIENT_SECRET` and `OPENSKY_CLIENT_ID_2` / `OPENSKY_CLIENT_SECRET_2`.
- Going global is a matter of changing (or removing) the bbox — same credit cost, more storage.
