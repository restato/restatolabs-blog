import {
  MigrationInventoryError,
  destinationForOldPath as destinationForOldPathImpl,
  validateMigrationInventory as validateMigrationInventoryImpl,
} from '../../scripts/lib/migration-inventory.mjs';

export type Disposition = 'keep' | 'merge' | 'archive' | 'remove';

export interface MigrationEntry {
  sourcePath: string;
  language: 'en' | 'ko';
  translationKey: string | null;
  oldUrl: string;
  targetUrl: string | null;
  disposition: Disposition;
  rationale: string;
  sourceCommit: string;
  evidenceQuality: 'first-party' | 'primary-sourced' | 'weak';
  editorialStatus: 'reviewed' | 'verified';
}

export { MigrationInventoryError };

/**
 * Checks every entry against the migration contract and reports every failure
 * at once through {@link MigrationInventoryError}.
 */
export function validateMigrationInventory(entries: unknown): MigrationEntry[] {
  return validateMigrationInventoryImpl(entries) as unknown as MigrationEntry[];
}

/**
 * The new URL an old blog path should redirect to, or null when the path is
 * unmapped or its entry was archived or removed.
 */
export function destinationForOldPath(
  entries: MigrationEntry[],
  pathname: string,
): string | null {
  return destinationForOldPathImpl(entries as unknown as Record<string, unknown>[], pathname);
}
