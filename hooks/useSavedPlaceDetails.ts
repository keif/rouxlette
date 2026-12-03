import { useCallback, useContext, useEffect, useState } from 'react';
import { RootContext } from '../context/RootContext';
import { fillSavedPlaces } from '../context/reducer';
import { getBusinessDetails } from '../api/yelp';
import { getGooglePlaceDetails } from '../providers/googleProvider';
import { BusinessProps } from './useResults';
import { logSafe } from '../utils/log';

const GOOGLE_PREFIX = 'google:';
// Concurrent detail requests per batch; keeps a long favorites list from
// firing every request at once.
const BATCH_SIZE = 5;

// Ids already requested this session (success or failure). Loaded details live
// in RootContext state, so a remount must not pay for them again; failures
// are only retried when the user asks.
const attempted = new Set<string>();
// Kept at module level too, so a screen remounted after a failure still shows
// "tap to retry" instead of a spinner for a request that will never run.
const failedThisSession = new Set<string>();
// Reloaded details, in memory only, for screens that need more than the
// fields copied into the saved entry (e.g. opening a history row).
const loadedThisSession = new Map<string, BusinessProps>();

export function getLoadedPlace(id: string): BusinessProps | undefined {
  return loadedThisSession.get(id);
}

export async function fetchPlaceDetails(id: string): Promise<BusinessProps | null> {
  if (id.startsWith(GOOGLE_PREFIX)) return getGooglePlaceDetails(id.slice(GOOGLE_PREFIX.length));
  // Bare ids are Yelp. Other prefixes (osm:) keep their stored content.
  if (!id.includes(':')) return (await getBusinessDetails(id)) ?? null;
  return null;
}

/**
 * Reload details for ID-only saved entries (see utils/savedPlaces) into memory.
 * Pass the ids that need details; each is requested at most once per session.
 * Returns the ids that failed to load (offline, place removed, no API key) and
 * a `retry` for a tap-to-retry row. Failed entries are never deleted.
 */
export function useSavedPlaceDetails(ids: string[]) {
  const { dispatch } = useContext(RootContext);
  const [failedIds, setFailedIds] = useState<Set<string>>(() => new Set(failedThisSession));

  const load = useCallback(async (toLoad: string[]) => {
    // Reserve every id before the first await: each filled batch re-renders the
    // screen, and the effect must not start a second load for ids still queued.
    // ponytail: concurrency is per load() call; overlapping loads (a retry during
    // a long initial load) can exceed BATCH_SIZE briefly. Add a shared queue if that matters.
    toLoad.forEach(id => attempted.add(id));
    for (let i = 0; i < toLoad.length; i += BATCH_SIZE) {
      const batch = toLoad.slice(i, i + BATCH_SIZE);
      const settled = await Promise.allSettled(batch.map(fetchPlaceDetails));
      const loaded: BusinessProps[] = [];
      const failed: string[] = [];
      settled.forEach((r, j) => {
        if (r.status === 'fulfilled' && r.value?.name) loaded.push({ ...r.value, id: batch[j] });
        else failed.push(batch[j]);
      });
      loaded.forEach(b => loadedThisSession.set(b.id, b));
      if (loaded.length) dispatch(fillSavedPlaces(loaded));
      loaded.forEach(b => failedThisSession.delete(b.id));
      failed.forEach(id => failedThisSession.add(id));
      setFailedIds(prev => {
        const next = new Set(prev);
        loaded.forEach(b => next.delete(b.id));
        failed.forEach(id => next.add(id));
        return next;
      });
      if (failed.length) logSafe('[useSavedPlaceDetails] Details failed to load', { count: failed.length });
    }
  }, [dispatch]);

  const key = ids.join('|');
  useEffect(() => {
    const pending = [...new Set(ids)].filter(id => !attempted.has(id));
    if (pending.length) load(pending);
    // `key` captures the id list; `ids` itself is a fresh array every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, load]);

  const retry = useCallback((id: string) => {
    setFailedIds(prev => {
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
    load([id]);
  }, [load]);

  return { failedIds, retry };
}

/** Test-only: forget which ids were requested this session. */
export function resetSavedPlaceDetailsSession() {
  attempted.clear();
  failedThisSession.clear();
  loadedThisSession.clear();
}
