import { BusinessProps } from '../hooks/useResults';
import { FavoriteItem, HistoryItem } from '../types/favorites';

/**
 * Saved places (favorites, blocked, history) live on-device indefinitely, so
 * what we persist is bounded by each provider's caching terms:
 * - Google Places: only the place ID may be stored.
 * - Yelp: content may be cached for at most 24 hours; business IDs indefinitely.
 * - OpenStreetMap: ODbL data may be stored (attribution is shown in the UI).
 *
 * So Google and Yelp entries are persisted as ID-only stubs and their details
 * are reloaded into memory when shown (see useSavedPlaceDetails). OSM entries
 * keep their content because nothing can reload them by id.
 */
export function canStoreContent(id: string): boolean {
  return typeof id === 'string' && id.startsWith('osm:');
}

/** A persisted stub has had its content stripped and needs a reload to display. */
export function needsDetails(item: { id?: string; name?: string }, id = item.id): boolean {
  return typeof id === 'string' && id.length > 0 && !canStoreContent(id) && !item.name;
}

export function businessToSavedItem(business: BusinessProps, addedAt = Date.now()): FavoriteItem {
  return {
    id: business.id,
    name: business.name,
    categories: business.categories?.map(c => c.title?.toLowerCase() || c.alias?.toLowerCase()).filter(Boolean) || [],
    imageUrl: business.image_url,
    rating: business.rating,
    price: business.price,
    isClosed: business.is_closed,
    location: {
      city: business.location?.city,
      address1: business.location?.address1,
      latitude: business.coordinates?.latitude,
      longitude: business.coordinates?.longitude,
    },
    addedAt,
  };
}

// Stored lists are untrusted: drop null/non-object rows here (the reducer's
// sanitizers would too) rather than throwing and losing the whole list.
const rows = <T>(items: T[]): T[] =>
  (Array.isArray(items) ? items : []).filter(item => item !== null && typeof item === 'object');

const hasId = (id: unknown): id is string => typeof id === 'string' && id.length > 0;

export function toStorableSavedItems(items: FavoriteItem[]): FavoriteItem[] {
  return rows(items).filter(item => hasId(item.id)).map(item =>
    canStoreContent(item.id) ? item : { id: item.id, name: '', categories: [], addedAt: item.addedAt },
  );
}

// History context (search term, typed location, the user's own coords and
// filters) is the user's data, not provider content, so it is kept.
export function toStorableHistory(items: HistoryItem[]): HistoryItem[] {
  return rows(items).filter(item => hasId(item.businessId)).map(item =>
    canStoreContent(item.businessId) ? item : { ...item, name: '' },
  );
}

/** Fill stubs with freshly loaded details. Entries that already have content are left alone. */
export function fillSavedItems(items: FavoriteItem[], byId: Map<string, BusinessProps>): FavoriteItem[] {
  let changed = false;
  const next = items.map(item => {
    const business = byId.get(item.id);
    if (!business || item.name) return item;
    changed = true;
    return businessToSavedItem(business, item.addedAt);
  });
  return changed ? next : items;
}

export function fillHistory(items: HistoryItem[], byId: Map<string, BusinessProps>): HistoryItem[] {
  let changed = false;
  const next = items.map(item => {
    const business = byId.get(item.businessId);
    if (!business || item.name) return item;
    changed = true;
    return { ...item, name: business.name };
  });
  return changed ? next : items;
}
