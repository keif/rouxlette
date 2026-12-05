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
// Requests currently running, so a repeated tap can't fire a second billed call.
const inFlight = new Set<string>();
const failureListeners = new Set<() => void>();
const notifyFailures = () => failureListeners.forEach(listener => listener());

export function getLoadedPlace(id: string): BusinessProps | undefined {
  return loadedThisSession.get(id);
}

/** Keep a place picked this session (in memory only) so its row opens with real details. */
export function rememberPlace(business: BusinessProps) {
  if (business?.id) loadedThisSession.set(business.id, business);
}

async function fetchPlaceDetails(id: string): Promise<BusinessProps | null> {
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
  // Failures are session-wide (one request per id serves every screen), so
  // every mounted consumer re-renders when the failed set changes.
  const [, setVersion] = useState(0);
  useEffect(() => {
    const listener = () => setVersion(v => v + 1);
    failureListeners.add(listener);
    return () => { failureListeners.delete(listener); };
  }, []);

  const load = useCallback(async (requested: string[]) => {
    const toLoad = requested.filter(id => !inFlight.has(id));
    // Reserve every id before the first await: each filled batch re-renders the
    // screen, and the effect must not start a second load for ids still queued.
    // ponytail: concurrency is per load() call; overlapping loads (a retry during
    // a long initial load) can exceed BATCH_SIZE briefly. Add a shared queue if that matters.
    toLoad.forEach(id => { attempted.add(id); inFlight.add(id); });
    for (let i = 0; i < toLoad.length; i += BATCH_SIZE) {
      const batch = toLoad.slice(i, i + BATCH_SIZE);
      const settled = await Promise.allSettled(batch.map(fetchPlaceDetails));
      batch.forEach(id => inFlight.delete(id));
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
      notifyFailures();
      if (failed.length) logSafe('[useSavedPlaceDetails] Details failed to load', { count: failed.length });
    }
  }, [dispatch]);

  const key = ids.join('|');
  useEffect(() => {
    const unique = [...new Set(ids)];
    // A stub can come back after its details loaded (another useHistory/useFavorites
    // consumer re-hydrates from storage). Refill those from memory, no request.
    const cached = unique.map(id => loadedThisSession.get(id)).filter((b): b is BusinessProps => !!b);
    if (cached.length) dispatch(fillSavedPlaces(cached));
    // rememberPlace() fills loadedThisSession without marking attempted; those need no request.
    const pending = unique.filter(id => !attempted.has(id) && !loadedThisSession.has(id));
    if (pending.length) load(pending);
    // `key` captures the id list; `ids` itself is a fresh array every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, load, dispatch]);

  const retry = useCallback((id: string) => {
    // Already loaded this session (the stub came back from a re-hydrate): refill, no request.
    const cached = loadedThisSession.get(id);
    if (cached) {
      dispatch(fillSavedPlaces([cached]));
      return;
    }
    failedThisSession.delete(id);
    notifyFailures();
    load([id]);
  }, [load, dispatch]);

  return { failedIds: new Set(failedThisSession), retry };
}

/** Test-only: forget which ids were requested this session. */
export function resetSavedPlaceDetailsSession() {
  attempted.clear();
  inFlight.clear();
  failedThisSession.clear();
  loadedThisSession.clear();
}
