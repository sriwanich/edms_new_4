export const DEFAULT_ENABLED_FEATURES: Record<string, boolean> = {
  overview: true,
  inbox: true,
  outbox: true,
  internal: true,
  admin: true,
  folders: true,
  aiscan: true,
  ai: true,
  workflow: true,
  surveys: true,
  notifications: true,
  logs: true,
  recycle: true,
  settings: true,
  active_users: true,
  smart_update: true,
};

export function parseEnabledFeatures(raw: unknown): Record<string, boolean> {
  const base = { ...DEFAULT_ENABLED_FEATURES };
  if (!raw) return base;
  try {
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      for (const [key, val] of Object.entries(parsed as Record<string, unknown>)) {
        if (typeof val === 'boolean') {
          base[key] = val;
        }
      }
    }
  } catch {
    // ignore malformed JSON and fall back to defaults
  }
  return base;
}
