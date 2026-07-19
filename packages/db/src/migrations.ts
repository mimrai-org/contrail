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
  for (const name of applied) {
    if (!availableSet.has(name)) {
      throw new Error(
        `Applied migration "${name}" is missing from the migrations directory — refusing to continue with a drifted history`,
      );
    }
  }
  const appliedSet = new Set(applied);
  return sorted.filter((name) => !appliedSet.has(name));
}
