/**
 * Registration facts derivable from an ICAO24 address.
 *
 * ICAO allocates each country a range of 24-bit addresses, and countries
 * sub-allocate. That allocation is a **registry fact**: it says who an
 * aircraft is registered to, and nothing whatsoever about what it was doing.
 * This module exists so that distinction is enforced by the shape of the data
 * rather than left to the model's discretion — the tools attach a label, and
 * the label is a noun phrase about registration with no verb in it.
 */

/**
 * `AE0000`–`AFFFFF`, allocated to the United States military.
 *
 * Checked against the demo Window before being encoded here: of the 686
 * aircraft seen in this range, **0%** carry an N-number callsign and 76.5%
 * carry a tactical-style one (SPADE31, VULCN92, BLADE17). Every other US
 * prefix (`a0`–`ad`) runs 29–55% N-numbers. The separation is clean.
 *
 * Note the converse does not hold. Military-operated aircraft are not all in
 * this block — contractor-operated aircraft fly on civil registrations, and at
 * least one (ATAC21, `a808d5`) shows up in the demo Window's ranked Events.
 * So this label is sound when present and says nothing when absent.
 */
const US_MILITARY = { from: 0xae0000, to: 0xafffff } as const;

/**
 * A short registration label, or `null` when nothing can be claimed.
 *
 * Deliberately returns `null` rather than "civil" or "unknown" for everything
 * else: absence of a military allocation is not evidence of a civil operator,
 * and a confident-sounding default is exactly how an unfounded claim gets into
 * an answer.
 */
export function describeRegistrationBlock(icao24: string): string | null {
  const address = Number.parseInt(icao24, 16);
  if (!Number.isFinite(address)) return null;
  if (address >= US_MILITARY.from && address <= US_MILITARY.to) {
    return "registered in the United States military ICAO address block";
  }
  return null;
}
