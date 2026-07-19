/**
 * Pure logic of the migration runner. History is tracked by file name only —
 * no checksums — which keeps comment-only edits to applied migrations safe;
 * the trade-off (semantic edits to applied SQL go undetected) is accepted for
 * a single-environment prototype. Every migration must be idempotent
 * (CREATE ... IF NOT EXISTS / additive ALTER): executing the DDL and
 * recording it in _migrations are two non-atomic steps.
 *
 * Single runner assumed — there is no exclusion mechanism. Two concurrent
 * runs can both record the same name in _migrations; the duplicate check
 * below then blocks every later run until the extra row is removed by hand
 * (DELETE FROM _migrations WHERE name = '...' keeping one copy).
 */

const MIGRATION_NAME = /^(\d{4})-[a-z0-9-]+\.sql$/;

export function migrationNumber(name: string): number {
  const match = MIGRATION_NAME.exec(name);
  if (!match) {
    throw new Error(
      `Invalid migration name "${name}" — expected NNNN-kebab-case.sql`,
    );
  }
  return Number(match[1]);
}

export function sortMigrations(names: string[]): string[] {
  const seen = new Map<number, string>();
  for (const name of names) {
    const number = migrationNumber(name);
    const existing = seen.get(number);
    if (existing) {
      throw new Error(`Duplicate migration number ${number}: "${existing}" and "${name}"`);
    }
    seen.set(number, name);
  }
  return [...names].sort((a, b) => migrationNumber(a) - migrationNumber(b));
}

export function pendingMigrations(available: string[], applied: string[]): string[] {
  const sorted = sortMigrations(available);
  const availableSet = new Set(sorted);
  const appliedSet = new Set<string>();
  for (const name of applied) {
    if (appliedSet.has(name)) {
      throw new Error(
        `Migration "${name}" is recorded more than once in _migrations — refusing to continue with a drifted history`,
      );
    }
    if (!availableSet.has(name)) {
      throw new Error(
        `Applied migration "${name}" is missing from the migrations directory — refusing to continue with a drifted history`,
      );
    }
    appliedSet.add(name);
  }
  // The applied history must be a contiguous prefix of the available
  // sequence: e.g. 0002 applied without 0001 means the environment diverged.
  for (const name of sorted.slice(0, appliedSet.size)) {
    if (!appliedSet.has(name)) {
      throw new Error(
        `Applied history is not contiguous: "${name}" was skipped while later migrations were applied — refusing to continue with a drifted history`,
      );
    }
  }
  return sorted.filter((name) => !appliedSet.has(name));
}
