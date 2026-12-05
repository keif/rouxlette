import googlePlaces, { hasGooglePlacesKey } from '../api/googlePlaces';
import { BusinessProps, HoursProps, OpenProps } from '../hooks/useResults';
import { haversineKm } from '../hooks/geoUtils';
import { ProviderSearchParams, RestaurantProvider } from './types';
import { COMMON_CUISINES, FOOD_CATEGORIES } from '../constants/foodCategories';

// Billing is per request and tiered by the fields requested, so ask only for
// what maps onto BusinessProps. rating/priceLevel/currentOpeningHours put this
// in the Enterprise SKU. Photos are deliberately omitted: each rendered photo is
// a separately billed request and the media URL needs the API key in it.
const FIELD_MASK = [
  'places.id',
  'places.displayName',
  'places.formattedAddress',
  'places.addressComponents',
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

// Google cuisine types → the Yelp category aliases that Yelp results carry and
// the Dealbreaker chips (COMMON_CUISINES) match on, same target as
// osmCuisineMap. applyFilters matches aliases exactly, so a type that lands on
// the wrong alias silently slips past a dealbreaker. One alias per type, the
// same one a Yelp result would have (fast food is Yelp's `hotdogs`, Indian is
// `indpak`), so Google and Yelp results filter identically. Anything not listed
// falls back to the type with a `_restaurant` suffix stripped (chinese, thai, ...).
const TYPE_TO_ALIAS: Record<string, string> = {
  fast_food_restaurant: 'hotdogs',
  hot_dog_restaurant: 'hotdogs',
  hot_dog_stand: 'hotdogs',
  hamburger_restaurant: 'burgers',
  indian_restaurant: 'indpak',
  american_restaurant: 'tradamerican',
  buffet_restaurant: 'buffets',
  steak_house: 'steakhouses',
  barbecue_restaurant: 'bbq',
  middle_eastern_restaurant: 'mideastern',
  asian_restaurant: 'asian',
  latin_american_restaurant: 'latin',
  soul_food_restaurant: 'soulfood',
  chicken_wings_restaurant: 'chicken_wings',
  taco_restaurant: 'tacos',
  breakfast_restaurant: 'breakfast_brunch',
  brunch_restaurant: 'breakfast_brunch',
  sandwich_shop: 'sandwiches',
  deli: 'delis',
  diner: 'diners',
  dessert_restaurant: 'desserts',
  dessert_shop: 'desserts',
  ice_cream_shop: 'icecream',
  juice_shop: 'juicebars',
  coffee_shop: 'coffee',
  tea_house: 'coffee',
  cafe: 'cafes',
  bar: 'bars',
  wine_bar: 'wine_bars',
  bakery: 'bakeries',
};

// Own-property lookup: a type string like "constructor" must not hit Object.prototype.
const aliasFor = (t: string): string | undefined =>
  Object.prototype.hasOwnProperty.call(TYPE_TO_ALIAS, t) ? TYPE_TO_ALIAS[t] : undefined;

const toAlias = (t: string) => aliasFor(t) ?? t.replace(/_restaurant$/, '');

export function mapGoogleTypesToAliases(types: string[] | undefined): string[] {
  if (!Array.isArray(types)) return [];
  const aliases = types.filter(t => typeof t === 'string' && !GENERIC_TYPES.has(t)).map(toAlias);
  return [...new Set(aliases)];
}

// Display titles for aliases: the chip label users already know, then the
// FOOD_CATEGORIES title. Unknown aliases fall back to a humanized Google type.
const ALIAS_TITLE = new Map<string, string>([
  ...FOOD_CATEGORIES.map(c => [c.alias, c.title] as [string, string]),
  ...COMMON_CUISINES.map(c => [c.alias, c.label] as [string, string]),
]);

const humanize = (alias: string) => {
  const words = alias.replace(/_/g, ' ').trim();
  return words ? words[0].toUpperCase() + words.slice(1) : words;
};

export function aliasTitle(alias: string): string {
  return ALIAS_TITLE.get(alias) ?? humanize(alias);
}

// Food & drink types beyond `restaurant`/`*_restaurant` and the alias map.
const OTHER_FOOD_TYPES = new Set([
  'meal_takeaway', 'meal_delivery', 'food_court', 'cafeteria', 'pub', 'bar_and_grill',
  'bagel_shop', 'donut_shop', 'acai_shop', 'cat_cafe', 'dog_cafe', 'confectionery',
]);

// Retail places Google also tags `food` (and sometimes `deli`/`bakery` for an
// in-store counter). A place whose primary type is one of these is a store.
const RETAIL_PRIMARY_TYPES = new Set([
  'grocery_store', 'supermarket', 'convenience_store', 'gas_station', 'liquor_store',
  'food_store', 'market', 'department_store', 'discount_store', 'warehouse_store',
  'drugstore', 'pharmacy', 'store',
]);

/**
 * `includedType: 'restaurant'` only biases Text Search; without
 * strictTypeFiltering Google still returns non-food places (e.g. an address-like
 * term matching a store). Strict filtering would also drop food places Google
 * doesn't tag `restaurant` (coffee shops, bakeries), so filter client-side.
 * The bare `food` tag is not enough: Google puts it on supermarkets and
 * convenience stores too.
 */
export function isFoodPlace(types: string[] | undefined, primaryType?: string): boolean {
  if (!Array.isArray(types)) return false;
  if (typeof primaryType === 'string' && RETAIL_PRIMARY_TYPES.has(primaryType)) return false;
  return types.some(t =>
    typeof t === 'string' &&
    (t === 'restaurant' || t.endsWith('_restaurant') || aliasFor(t) !== undefined || OTHER_FOOD_TYPES.has(t)),
  );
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

// Pull one address component by type (e.g. locality → city).
function addressPart(components: any, type: string, short = false): string {
  if (!Array.isArray(components)) return '';
  const part = components.find((c: any) => Array.isArray(c?.types) && c.types.includes(type));
  const text = short ? part?.shortText : part?.longText;
  return typeof text === 'string' ? text : '';
}

// origin is omitted for saved-place reloads, where distance isn't shown.
function toBusiness(place: any, origin?: { latitude: number; longitude: number }): BusinessProps | null {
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
    categories: aliases.map(a => ({ alias: a, title: a === primaryAlias && primaryTitle ? primaryTitle : aliasTitle(a) })),
    rating: typeof place.rating === 'number' ? place.rating : 0,
    review_count: typeof place.userRatingCount === 'number' ? place.userRatingCount : 0,
    price: PRICE_LEVEL[place.priceLevel] ?? '',
    hours: mapGoogleHours(place.currentOpeningHours, place.regularOpeningHours),
    // Yelp's is_closed means "permanently closed"; also drop temporary closures.
    is_closed: place.businessStatus === 'CLOSED_PERMANENTLY' || place.businessStatus === 'CLOSED_TEMPORARILY',
    distance: origin ? Math.round(haversineKm(origin, { latitude: lat, longitude: lon }) * 1000) : 0,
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
      // City powers saved-place search and the map link, so take it from the
      // structured components (postal_town covers UK-style addresses).
      city: addressPart(place.addressComponents, 'locality') || addressPart(place.addressComponents, 'postal_town'),
      country: addressPart(place.addressComponents, 'country', true),
      display_address: address ? [address] : [],
      state: addressPart(place.addressComponents, 'administrative_area_level_1', true),
      zip_code: addressPart(place.addressComponents, 'postal_code'),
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
      // Drop closed places here, not later: a closed-only page must come back
      // empty so the registry falls through to Yelp/OSM.
      if (business && !business.is_closed && isFoodPlace(place.types, place.primaryType) && business.distance <= radius) businesses.push(business);
    }
    return businesses;
  },
};

// Saved rows show name, cuisine, address, rating, price and closed status, so
// ask for only those. No hours/phones: the detail sheet for a saved place never
// had them, and leaving them out keeps each reload in a cheaper tier.
const DETAILS_FIELD_MASK = [
  'id',
  'displayName',
  'formattedAddress',
  'addressComponents',
  'location',
  'types',
  'primaryType',
  'primaryTypeDisplayName',
  'businessStatus',
  'rating',
  'userRatingCount',
  'priceLevel',
].join(',');

/**
 * Place Details (New) for a saved `google:` entry. Place IDs are the only
 * Google content we may store, so saved places are reloaded from here each
 * session. Returns null when Google no longer has the place.
 */
export async function getGooglePlaceDetails(placeId: string, signal?: AbortSignal): Promise<BusinessProps | null> {
  if (!hasGooglePlacesKey()) throw new Error('Google provider requires GOOGLE_API_KEY');
  const response = await googlePlaces.get(`/places/${encodeURIComponent(placeId)}`, {
    headers: { 'X-Goog-FieldMask': DETAILS_FIELD_MASK },
    signal,
  });
  return toBusiness(response?.data);
}
