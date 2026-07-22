-- Dictionary-encode the flights dimensions that GROUP BY works hardest:
-- route aggregation (origin, destination) and fleet breakdowns (typecode).
--
-- Measured with uniq() over the 66,010,819-row table on 2026-07-23:
--   typecode      1,106  — comfortably inside the <10K LowCardinality guideline
--   origin       15,588  — slightly above it
--   destination  17,262  — slightly above it
-- origin/destination get the encoding anyway: airport codes are 4-byte strings
-- repeated 66M times, the per-part dictionary (≤17K entries, UInt16 keys) is
-- negligible next to multi-million-row parts, and these two lead the ORDER BY,
-- so every route query walks them. The genuinely high-cardinality dims stay
-- String — number 122K, registration 164K, icao24 189K, callsign 898K distinct
-- — where a dictionary would approach the data it encodes.
--
-- Converting ORDER BY key columns (origin, destination) to LowCardinality is
-- accepted by this server — verified with a probe ALTER before shipping. The
-- statement queues an asynchronous mutation that rewrites three columns;
-- check `system.mutations WHERE table = 'flights'` is empty of unfinished
-- rows before trusting size or timing measurements taken after it.
--
-- A future re-seed keeps these types: publishViaStaging clones the live
-- schema (CREATE TABLE … AS flights) rather than re-running migration 0001.
ALTER TABLE flights
    MODIFY COLUMN origin LowCardinality(String),
    MODIFY COLUMN destination LowCardinality(String),
    MODIFY COLUMN typecode LowCardinality(String)
