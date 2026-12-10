/**
 * This bundle's build ID, baked in by vite.config.ts: UTC build time, short commit, "-dirty" for uncommitted changes
 * (e.g. 2026-12-09T15:30:12Z-3d8552a). Absent outside Vite (Node tests, other configs), where it is undefined.
 */
export const BUILD_ID: string | undefined = typeof __BUILD_ID__ === 'string' ? __BUILD_ID__ : undefined;
