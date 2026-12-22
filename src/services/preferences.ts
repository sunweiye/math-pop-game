const STORAGE_KEY = 'math-pop.preferences.v1';

/** Read untrusted, origin-local preferences. A missing or blocked store uses defaults. */
export function readPreferences(): Record<string, unknown> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const value: unknown = JSON.parse(raw);
      if (isPreferenceRecord(value)) {
        return value;
      }
    }
  } catch {
    // Private browsing policies and invalid JSON must not block startup.
  }
  return {};
}

/** Narrow only the container. Each consumer validates its own fields. */
function isPreferenceRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Commit the settings together, preserving keys owned by other games.
 * @param changes - Validated preferences from the settings dialog.
 * @returns False if this origin cannot persist the change.
 */
export function savePreferences(changes: Record<string, string | boolean>): boolean {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...readPreferences(), ...changes }));
    return true;
  } catch {
    // Keep using the selected settings in memory if persistence is unavailable.
    return false;
  }
}
