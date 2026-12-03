import googlePlaces, { hasGooglePlacesKey } from '../api/googlePlaces';
import { BusinessProps, HoursProps, OpenProps } from '../hooks/useResults';
import { haversineKm } from '../hooks/geoUtils';
import { ProviderSearchParams, RestaurantProvider } from './types';

// Billing is per request and tiered by the fields requested, so ask only for
// what maps onto BusinessProps. rating/priceLevel/currentOpeningHours put this
// in the Enterprise SKU. Photos are deliberately omitted: each rendered photo is
// a separately billed request and the media URL needs the API key in it.
const FIELD_MASK = [
  'places.id',
  'places.displayName',
  'places.formattedAddress',
  'places.location',
  'places.types',
  'places.primaryType',
  'places.primaryTypeDisplayName',
  'places.businessStatus',
  'places.rating',
  'places.userRatingCount',
  'places.priceLevel',
  'places.nationalPhoneNumber',
  'places.internationalPhoneNumber',
  'places.currentOpeningHours',
  'places.regularOpeningHours',
].join(',');

// Places API caps locationBias circles at 50 km.
const MAX_RADIUS_METERS = 50000;

const PRICE_LEVEL: Record<string, string> = {
  PRICE_LEVEL_INEXPENSIVE: '$',
  PRICE_LEVEL_MODERATE: '$$',
  PRICE_LEVEL_EXPENSIVE: '$$$',
  PRICE_LEVEL_VERY_EXPENSIVE: '$$$$',
};

// Google types that carry no cuisine signal (generic or service/fulfilment tags).
const GENERIC_TYPES = new Set([
  'restaurant',
  'food',
  'point_of_interest',
  'establishment',
  'store',
  'service',
  'food_store',
  'meal_takeaway',
  'meal_delivery',
  'food_delivery',
  'pizza_delivery',
  'catering_service',
  'shipping_service',
]);

// Google cuisine types → the canonical (Yelp-style) alias space used by
// COMMON_CUISINES and Dealbreakers (same target as osmCuisineMap). Anything not
// listed falls back to the type with a `_restaurant` suffix stripped.
const TYPE_TO_ALIAS: Record<string, string> = {
  hamburger_restaurant: 'burgers',
  indian_restaurant: 'indpak',
  american_restaurant: 'tradamerican',
  coffee_shop: 'coffee',
  cafe: 'cafes',
  bar: 'bars',
  bakery: 'bakeries',
};

export function mapGoogleTypesToAliases(types: string[] | undefined): string[] {
  if (!Array.isArray(types)) return [];
  const aliases = types
    .filter(t => typeof t === 'string' && !GENERIC_TYPES.has(t))
    .map(t => TYPE_TO_ALIAS[t] ?? t.replace(/_restaurant$/, ''));
  return [...new Set(aliases)];
}

const hhmm = (hour = 0, minute = 0) =>
  `${String(hour).padStart(2, '0')}${String(minute).padStart(2, '0')}`;

// Google weekdays are Sunday=0; Yelp-shaped hours (what the UI reads) are Monday=0.
const toYelpDay = (googleDay: number) => (googleDay + 6) % 7;

/**
 * Convert Places hours into the Yelp-shaped `hours[0]` the UI and the open-now
 * filter read. Returns undefined when Google has no hours, so the business is
 * treated exactly like a Yelp result without hours.
 *
 * `is_open_now` comes from currentOpeningHours (it accounts for holiday/special
 * hours). The weekly schedule comes from regularOpeningHours: current hours are
 * a dated 7-day window that starts at today 00:00, so an overnight period that
 * began yesterday shows up as a spurious "0000–0230" slot today.
 */
export function mapGoogleHours(current: any, regular?: any): HoursProps[] | undefined {
  const openNow = typeof current?.openNow === 'boolean' ? current.openNow : regular?.openNow;
  if (typeof openNow !== 'boolean') return undefined;
  const source = Array.isArray(regular?.periods) ? regular.periods : current?.periods;
  const periods: any[] = Array.isArray(source) ? source : [];

  // Open 24/7 is a single period with an open time and no close.
  if (periods.length === 1 && periods[0]?.open && !periods[0]?.close) {
    const open: OpenProps[] = [0, 1, 2, 3, 4, 5, 6].map(day => ({
      day,
      start: '0000',
      end: '2359',
      is_overnight: false,
    }));
    return [{ hours_type: 'REGULAR', is_open_now: openNow, open }];
  }

  const open: OpenProps[] = periods
    .filter(p => typeof p?.open?.day === 'number' && typeof p?.close?.day === 'number')
    .map(p => ({
      day: toYelpDay(p.open.day),
      start: hhmm(p.open.hour, p.open.minute),
      end: hhmm(p.close.hour, p.close.minute),
      is_overnight: p.close.day !== p.open.day,
    }));
  return [{ hours_type: 'REGULAR', is_open_now: openNow, open }];
}

function toBusiness(place: any, origin: { latitude: number; longitude: number }): BusinessProps | null {
  const name: string | undefined = place?.displayName?.text;
  const lat = place?.location?.latitude;
  const lon = place?.location?.longitude;
  if (!place?.id || !name || typeof lat !== 'number' || typeof lon !== 'number') return null;

  const aliases = mapGoogleTypesToAliases(place.types);
  const primaryAlias = place.primaryType ? mapGoogleTypesToAliases([place.primaryType])[0] : undefined;
  const primaryTitle: string | undefined = place.primaryTypeDisplayName?.text;
  const address: string = place.formattedAddress ?? '';

  return {
    // Provider-prefixed id: keeps Yelp detail enrichment from firing on it
    // (useBusinessDetails skips any id containing ':').
    id: `google:${place.id}`,
    alias: '',
    name,
    coordinates: { latitude: lat, longitude: lon },
    categories: aliases.map(a => ({ alias: a, title: a === primaryAlias && primaryTitle ? primaryTitle : a })),
    rating: typeof place.rating === 'number' ? place.rating : 0,
    review_count: typeof place.userRatingCount === 'number' ? place.userRatingCount : 0,
    price: PRICE_LEVEL[place.priceLevel] ?? '',
    hours: mapGoogleHours(place.currentOpeningHours, place.regularOpeningHours),
    // Yelp's is_closed means "permanently closed"; also drop temporary closures.
    is_closed: place.businessStatus === 'CLOSED_PERMANENTLY' || place.businessStatus === 'CLOSED_TEMPORARILY',
    distance: Math.round(haversineKm(origin, { latitude: lat, longitude: lon }) * 1000),
    display_phone: place.nationalPhoneNumber ?? '',
    phone: (place.internationalPhoneNumber ?? '').replace(/[^\d+]/g, ''),
    image_url: '',
    photos: [],
    transactions: [],
    // The UI labels `url` as a Yelp link; leave it empty so no mislabeled button renders.
    url: '',
    location: {
      address1: address.split(',')[0]?.trim() ?? '',
      address2: null,
      address3: '',
      city: '',
      country: '',
      display_address: address ? [address] : [],
      state: '',
      zip_code: '',
    },
  };
}

/**
 * Google Places (Text Search, New) adapter.
 *
 * One Text Search call per search: `textQuery` is the term (or "restaurants"),
 * biased to a circle around the user. A bias can return places outside the
 * circle, so results are trimmed to the radius client-side.
 *
 * cachePolicy is no-store: Google's terms forbid caching Places content other
 * than place IDs.
 */
export const googleProvider: RestaurantProvider = {
  id: 'google',
  cachePolicy: 'no-store',
  async search({ term, coordinates, radiusMeters, signal }: ProviderSearchParams): Promise<BusinessProps[]> {
    // Throw (not []) so the registry records the reason and falls through,
    // matching osmProvider: an empty array would read as "searched, found nothing".
    if (!hasGooglePlacesKey()) throw new Error('Google provider requires GOOGLE_API_KEY');
    if (!coordinates?.latitude || !coordinates?.longitude) {
      throw new Error('Google provider requires coordinates');
    }

    const radius = Math.min(MAX_RADIUS_METERS, Math.max(1, radiusMeters));
    // ponytail: first page only (max 20). Each extra page is another billed call; add nextPageToken paging if 20 proves too few to spin from.
    const response = await googlePlaces.post(
      '/places:searchText',
      {
        textQuery: term.trim() || 'restaurants',
        includedType: 'restaurant',
        pageSize: 20,
        locationBias: {
          circle: {
            center: { latitude: coordinates.latitude, longitude: coordinates.longitude },
            radius,
          },
        },
      },
      { headers: { 'X-Goog-FieldMask': FIELD_MASK }, signal },
    );

    const places: any[] = Array.isArray(response?.data?.places) ? response.data.places : [];
    const businesses: BusinessProps[] = [];
    for (const place of places) {
      const business = toBusiness(place, coordinates);
      if (business && business.distance <= radius) businesses.push(business);
    }
    return businesses;
  },
};
