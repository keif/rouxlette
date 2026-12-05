import { useContext, useCallback, useEffect, useRef } from 'react';
import { RootContext } from '../context/RootContext';
import { addFavorite, removeFavorite, hydrateFavorites } from '../context/reducer';
import { STORAGE_KEYS, DEBOUNCE_PERSISTENCE_MS } from '../types/favorites';
import { BusinessProps } from './useResults';
import usePersistentStorage from './usePersistentStorage';
import { logSafe } from '../utils/log';
import { businessToSavedItem, toStorableSavedItems } from '../utils/savedPlaces';

// Track hydration globally to prevent multiple hydrations across hook instances
let favoritesHydrated = false;

export function useFavorites() {
  const { state, dispatch } = useContext(RootContext);
  const storage = usePersistentStorage({
    keyPrefix: '@roux',
    debug: __DEV__,
    debounceMs: DEBOUNCE_PERSISTENCE_MS,
  });
  const hasHydratedRef = useRef(false);
  const lastPersistedRef = useRef<string>('');

  // Hydrate favorites from storage ONCE on first mount
  useEffect(() => {
    if (favoritesHydrated || hasHydratedRef.current) {
      return;
    }
    hasHydratedRef.current = true;
    favoritesHydrated = true;

    const loadFavorites = async () => {
      try {
        const storedFavorites = await storage.getItem(STORAGE_KEYS.FAVORITES);
        if (storedFavorites && Array.isArray(storedFavorites)) {
          logSafe('[useFavorites] Hydrating favorites', { count: storedFavorites.length });
          // Strip on load too, so entries saved before ID-only storage don't
          // display stale provider content; the persist effect rewrites them.
          dispatch(hydrateFavorites(toStorableSavedItems(storedFavorites)));
          lastPersistedRef.current = JSON.stringify(storedFavorites);
        }
      } catch (error) {
        logSafe('[useFavorites] Error loading favorites', { error: error?.message });
      }
    };

    loadFavorites();
  }, [dispatch, storage]);

  // Persist favorites when state changes
  useEffect(() => {
    // Don't persist until we've hydrated
    if (!favoritesHydrated) return;

    // Persist ID-only stubs for Google/Yelp; comparing the stripped form means
    // reloading details into memory never triggers a write.
    const storable = toStorableSavedItems(state.favorites);
    const currentJson = JSON.stringify(storable);
    // Skip if nothing changed
    if (currentJson === lastPersistedRef.current) return;

    const persistFavorites = async () => {
      try {
        await storage.setItem(STORAGE_KEYS.FAVORITES, storable);
        lastPersistedRef.current = currentJson;
        logSafe('[useFavorites] Persisted favorites', { count: state.favorites.length });
      } catch (error) {
        logSafe('[useFavorites] Error persisting favorites', { error: error?.message });
      }
    };

    persistFavorites();
  }, [state.favorites, storage]);

  // Check if a business is favorited
  const isFavorite = useCallback((businessId: string): boolean => {
    return state.favorites.some(fav => fav.id === businessId);
  }, [state.favorites]);

  // Add a favorite
  const addFavoriteItem = useCallback((business: BusinessProps) => {
    const favoriteItem = businessToSavedItem(business);
    logSafe('[useFavorites] Adding favorite', { businessId: business.id, name: business.name });
    dispatch(addFavorite(favoriteItem));
  }, [dispatch]);

  // Remove a favorite
  const removeFavoriteItem = useCallback((businessId: string) => {
    logSafe('[useFavorites] Removing favorite', { businessId });
    dispatch(removeFavorite(businessId));
  }, [dispatch]);

  // Toggle favorite status
  const toggleFavorite = useCallback((business: BusinessProps) => {
    if (isFavorite(business.id)) {
      removeFavoriteItem(business.id);
    } else {
      addFavoriteItem(business);
    }
  }, [isFavorite, addFavoriteItem, removeFavoriteItem]);

  return {
    favorites: state.favorites,
    isFavorite,
    addFavorite: addFavoriteItem,
    removeFavorite: removeFavoriteItem,
    toggleFavorite,
  };
}