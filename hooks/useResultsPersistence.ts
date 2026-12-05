import { useCallback, useMemo, useRef } from 'react';
import usePersistentStorage from './usePersistentStorage';
import { BusinessProps } from './useResults';
import { logSafe, logArray } from '../utils/log';

// Cache version to bust corrupted entries
export const CACHE_VERSION = 'v2';

// Yelp's API terms allow caching content for at most 24 hours (business IDs
// excepted), so cached search results expire after that. Google results are
// never cached (cachePolicy 'no-store'), and OSM results ride along harmlessly.
export const CACHE_TTL_MS = 24 * 60 * 60 * 1000;

// Entries are stored as { cachedAt, businesses }. Bare arrays are from before
// timestamps existed: their age is unknown, so they count as expired.
interface CacheEntry {
  cachedAt: number;
  businesses: BusinessProps[];
}

const STORAGE_PREFIX = '@roux:';
const SEARCH_KEY_PART = ':search:';

function freshBusinesses(raw: any, now = Date.now()): BusinessProps[] | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const { cachedAt, businesses } = raw as Partial<CacheEntry>;
  if (typeof cachedAt !== 'number' || !Number.isFinite(cachedAt) || !Array.isArray(businesses)) return null;
  const age = now - cachedAt;
  // A future timestamp (clock change) can't be trusted either.
  if (age < 0 || age >= CACHE_TTL_MS) return null;
  return businesses;
}

const isExpiredEntry = (raw: any, now = Date.now()) => freshBusinesses(raw, now) === null;

// Corruption detector
const BAD = '[MAX_DEPTH_EXCEEDED]';
const isValidBusiness = (b: any): b is BusinessProps => {
  return (
    b &&
    typeof b.id === 'string' &&
    typeof b.name === 'string' &&
    b.coordinates &&
    typeof b.coordinates.latitude === 'number' &&
    typeof b.coordinates.longitude === 'number' &&
    !JSON.stringify(b).includes(BAD)
  );
};

/**
 * Hardened persistence hook for restaurant search results caching.
 * 
 * Prevents the AsyncStorage feedback loop by:
 * - Using debounced writes
 * - Implementing proper cache key management
 * - Only saving when results actually change
 * - Graceful error handling
 */
export default function useResultsPersistence() {
  const storage = usePersistentStorage({
    debug: __DEV__,
    debounceMs: 1000, // Longer delay for search results since they're larger
  });

  // Track cache keys to prevent duplicate requests
  const activeCacheKeys = useRef<Set<string>>(new Set());

  /**
   * Generate a versioned cache key from search parameters
   */
  const generateCacheKey = useCallback((location: string, term: string, coords?: any, radiusMeters?: number): string => {
    const normalizedTerm = term.trim().toLowerCase();
    // Radius is part of the cache identity: a 1-mile fetch must not satisfy a
    // 25-mile request (#55). Omitted when undefined so callers that don't pass
    // a radius keep their legacy keys.
    const radiusSuffix = radiusMeters != null ? `:r${Math.round(radiusMeters)}` : '';

    if (coords?.latitude && coords?.longitude) {
      // Use coordinates for more precise caching
      const lat = coords.latitude.toFixed(4);
      const lng = coords.longitude.toFixed(4);
      return `${CACHE_VERSION}:search:${lat},${lng}:${normalizedTerm}${radiusSuffix}`;
    }

    // Fallback to location string
    const normalizedLocation = location.trim().toLowerCase();
    return `${CACHE_VERSION}:search:${normalizedLocation}:${normalizedTerm}${radiusSuffix}`;
  }, []);

  /**
   * Load cached results for a search with corruption detection
   */
  const getCachedResults = useCallback(async (
    location: string,
    term: string,
    coords?: any,
    radiusMeters?: number
  ): Promise<BusinessProps[] | null> => {
    const cacheKey = generateCacheKey(location, term, coords, radiusMeters);
    
    try {
      const raw = await storage.getItem<CacheEntry>(cacheKey);
      const cached = freshBusinesses(raw);
      if (raw && !cached) {
        logSafe('[useResultsPersistence] Cache expired', { cacheKey });
        await storage.deleteItem?.(cacheKey);
        return null;
      }

      if (cached) {
        // Validate all businesses - if any are corrupt, treat as cache miss
        if (cached.length > 0 && !cached.every(isValidBusiness)) {
          logSafe(`[useResultsPersistence] Cache corrupted for: ${cacheKey}, treating as miss`);
          return null;
        }
        
        logArray(`useResultsPersistence cache hit for: ${cacheKey}`, cached, { limit: 3 });
        return cached;
      }
      
      logSafe(`[useResultsPersistence] Cache miss for: ${cacheKey}`);
      return null;
    } catch (error: any) {
      logSafe(`[useResultsPersistence] Failed to load cache for ${cacheKey}`, { message: error?.message });
      return null;
    }
  }, [storage, generateCacheKey]);

  /**
   * Save search results to cache
   */
  const cacheResults = useCallback(async (
    location: string,
    term: string,
    results: BusinessProps[],
    coords?: any,
    radiusMeters?: number
  ): Promise<void> => {
    const cacheKey = generateCacheKey(location, term, coords, radiusMeters);
    
    // Prevent duplicate cache operations for the same key
    if (activeCacheKeys.current.has(cacheKey)) {
      logSafe(`[useResultsPersistence] Cache operation already in progress for: ${cacheKey}`);
      return;
    }
    
    activeCacheKeys.current.add(cacheKey);
    
    try {
      // Only cache if we have valid results
      if (Array.isArray(results) && results.length > 0) {
        logArray(`useResultsPersistence caching results for: ${cacheKey}`, results, { limit: 3 });
        await storage.setItem(cacheKey, { cachedAt: Date.now(), businesses: results } as CacheEntry);
      }
    } catch (error: any) {
      logSafe(`[useResultsPersistence] Failed to cache results for ${cacheKey}`, { message: error?.message });
    } finally {
      // Always remove from active keys, even on error
      activeCacheKeys.current.delete(cacheKey);
    }
  }, [storage, generateCacheKey]);

  /**
   * Delete search-cache entries older than maxAgeHours (default and maximum:
   * the 24-hour Yelp limit), plus pre-timestamp entries whose age is unknown.
   * Runs on startup and hourly from useResults.
   */
  const clearOldCache = useCallback(async (maxAgeHours: number = 24): Promise<void> => {
    try {
      const AsyncStorage = require('@react-native-async-storage/async-storage').default;
      const allKeys: string[] = await AsyncStorage.getAllKeys();
      const searchKeys = allKeys.filter(k => k.startsWith(STORAGE_PREFIX) && k.includes(SEARCH_KEY_PART));
      if (searchKeys.length === 0) return;

      // Never keep longer than the TTL, even if a caller asks for more.
      const maxAgeMs = Math.min(maxAgeHours * 60 * 60 * 1000, CACHE_TTL_MS);
      const now = Date.now();
      const pairs: [string, string | null][] = await AsyncStorage.multiGet(searchKeys);
      const expired = pairs
        .filter(([, value]) => {
          let raw: any = null;
          try {
            raw = value ? JSON.parse(value) : null;
          } catch {
            return true; // unparseable: drop it
          }
          return isExpiredEntry(raw, now) || now - raw.cachedAt >= maxAgeMs;
        })
        .map(([key]) => key);

      if (expired.length > 0) {
        await AsyncStorage.multiRemove(expired);
        logSafe('[useResultsPersistence] Removed expired search cache entries', { count: expired.length });
      }
    } catch (error: any) {
      logSafe('[useResultsPersistence] Failed to clear old cache', { message: error?.message });
    }
  }, []);

  /**
   * Clear old corrupted cache entries (one-time cleanup)
   */
  const clearCorruptedCache = useCallback(async (): Promise<void> => {
    if (!__DEV__) return; // Only run in development for safety
    
    try {
      // Use direct AsyncStorage import for cleanup
      const AsyncStorage = require('@react-native-async-storage/async-storage').default;
      const allKeys = await AsyncStorage.getAllKeys();
      
      // Find old cache keys without version prefix (corrupted entries)
      const corruptedKeys = allKeys.filter((key: string) => 
        key.startsWith('search:') && !key.startsWith(`${CACHE_VERSION}:`)
      );
      
      if (corruptedKeys.length > 0) {
        logSafe(`[useResultsPersistence] Clearing ${corruptedKeys.length} corrupted cache entries`);
        await AsyncStorage.multiRemove(corruptedKeys);
      }
    } catch (error: any) {
      logSafe('[useResultsPersistence] Failed to clear corrupted cache', { message: error?.message });
    }
  }, []);

  /**
   * Clear all cached results
   */
  const clearAllCache = useCallback(async (): Promise<void> => {
    try {
      // Get all storage keys and remove search-related ones
      const allKeys = await storage.getAllItems();
      
      // This is a simplified version - in practice, you'd want to 
      // iterate through keys and delete only search-related ones
      logSafe('[useResultsPersistence] Clearing all search cache');
      
      // TODO: Implement selective cache clearing
      
    } catch (error: any) {
      logSafe('[useResultsPersistence] Failed to clear cache', { message: error?.message });
    }
  }, [storage]);

  /**
   * Load cached results using a specific cache key (for enhanced search) with corruption detection
   */
  const getCachedResultsByKey = useCallback(async (cacheKey: string): Promise<BusinessProps[] | null> => {
    try {
      if (activeCacheKeys.current.has(cacheKey)) {
        logSafe('[useResultsPersistence] Request already in flight for cache key', { cacheKey });
        return null;
      }

      activeCacheKeys.current.add(cacheKey);
      
      const raw = await storage.getItem<CacheEntry>(cacheKey);
      const cached = freshBusinesses(raw);
      if (raw && !cached) {
        logSafe('[useResultsPersistence] Cache expired for key', { cacheKey });
        await storage.deleteItem?.(cacheKey);
        return null;
      }
      if (cached && cached.length > 0) {
        // Validate all businesses - if any are corrupt, treat as cache miss
        if (!cached.every(isValidBusiness)) {
          logSafe(`[useResultsPersistence] Cache corrupted for key: ${cacheKey}, treating as miss`);
          return null;
        }
        
        logArray('[useResultsPersistence] Cache hit for key', cached, 2);
        return cached;
      }
      
      return null;
    } catch (error: any) {
      logSafe('[useResultsPersistence] Cache read error', { cacheKey, error: error?.message });
      return null;
    } finally {
      activeCacheKeys.current.delete(cacheKey);
    }
  }, [storage]);

  /**
   * Cache results using a specific cache key (for enhanced search)
   */
  const cacheResultsByKey = useCallback(async (cacheKey: string, businesses: BusinessProps[]): Promise<void> => {
    if (!businesses || !Array.isArray(businesses) || businesses.length === 0) {
      logSafe('[useResultsPersistence] Skipping cache - no valid businesses to store');
      return;
    }

    try {
      await storage.setItem(cacheKey, { cachedAt: Date.now(), businesses } as CacheEntry);
      logSafe('[useResultsPersistence] Cached results by key', { 
        cacheKey, 
        count: businesses.length 
      });
    } catch (error: any) {
      logSafe('[useResultsPersistence] Cache write error', { 
        cacheKey, 
        error: error?.message 
      });
    }
  }, [storage]);

  // Memoized so consumers' effects (useResults' cleanup interval) don't reset
  // on every render.
  return useMemo(() => ({
    getCachedResults,
    cacheResults,
    getCachedResultsByKey,
    cacheResultsByKey,
    clearOldCache,
    clearAllCache,
    clearCorruptedCache,
    generateCacheKey,
  } as const), [getCachedResults, cacheResults, getCachedResultsByKey, cacheResultsByKey, clearOldCache, clearAllCache, clearCorruptedCache, generateCacheKey]);
}

/**
 * Example integration with useResults hook:
 * 
 * // In useResults.ts
 * export default function useResults() {
 *   const [results, setResults] = useState(INIT_RESULTS);
 *   const resultsPersistence = useResultsPersistence();
 *   
 *   const searchApi = useCallback(async (location: string, term: string, coords?: any) => {
 *     try {
 *       // First, check cache
 *       const cached = await resultsPersistence.getCachedResults(location, term, coords);
 *       if (cached) {
 *         setResults({ id: uuid(), businesses: cached });
 *         return;
 *       }
 *       
 *       // Make API call
 *       const response = await yelp.get('/businesses/search', {
 *         params: { location, term, limit: 50 }
 *       });
 *       
 *       const businesses = response.data.businesses.filter(b => !b.is_closed);
 *       
 *       // Cache the results
 *       await resultsPersistence.cacheResults(location, term, businesses, coords);
 *       
 *       setResults({ id: uuid(), businesses });
 *     } catch (error) {
 *       logSafe('Search API error', { message: error?.message });
 *     }
 *   }, [resultsPersistence]);
 *   
 *   return [term, results, searchApi] as const;
 * }
 */