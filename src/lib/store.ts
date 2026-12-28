/**
 * Store selection and per-process memoization.
 *
 * Turso (TURSO_DATABASE_URL + TURSO_AUTH_TOKEN) when configured; otherwise the
 * JSONL dev fallback (DEV_STORE_PATH, default data/ringback.jsonl) whose active
 * status the UI surfaces as a banner.
 *
 * getStore() memoizes one instance per process; __resetStoreForTests() clears
 * the cache so tests can change environment variables.
 */
import { getConfig, type Config } from "./config";
import { JsonlStore } from "./store-jsonl";
import { TursoStore } from "./turso";
import type { Store } from "./types";

export function createStore(config: Config): Store {
  if (config.storeMode === "turso" && config.tursoDatabaseUrl !== null && config.tursoAuthToken !== null) {
    return new TursoStore(config.tursoDatabaseUrl, config.tursoAuthToken);
  }
  return new JsonlStore(config.devStorePath);
}

let cached: Store | null = null;

export function getStore(): Store {
  if (cached === null) {
    cached = createStore(getConfig());
  }
  return cached;
}

/** Test-only: drop the memoized store so the next getStore() reads fresh env. */
export function __resetStoreForTests(): void {
  cached = null;
}
