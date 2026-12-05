import { googleProvider, mapGoogleHours, mapGoogleTypesToAliases, isFoodPlace, getGooglePlaceDetails, aliasTitle } from '../googleProvider';
import { computeVisibleResults } from '../../context/reducer';
import { initialFilters } from '../../context/state';
import { COMMON_CUISINES } from '../../constants/foodCategories';

const mockHasKey = jest.fn(() => true);
jest.mock('../../api/googlePlaces', () => ({
  __esModule: true,
  default: { post: jest.fn(), get: jest.fn() },
  hasGooglePlacesKey: () => mockHasKey(),
}));
import googlePlaces from '../../api/googlePlaces';
const mockPost = (googlePlaces as any).post as jest.Mock;
const mockGet = (googlePlaces as any).get as jest.Mock;

const origin = { latitude: 40, longitude: -83 };

const place = (overrides: any = {}) => ({
  id: 'ChIJ123',
  displayName: { text: 'Pie Shop' },
  formattedAddress: '123 Main St, Columbus, OH 43215, USA',
  addressComponents: [
    { longText: '123', shortText: '123', types: ['street_number'] },
    { longText: 'Columbus', shortText: 'Columbus', types: ['locality', 'political'] },
    { longText: 'Ohio', shortText: 'OH', types: ['administrative_area_level_1', 'political'] },
    { longText: '43215', shortText: '43215', types: ['postal_code'] },
    { longText: 'United States', shortText: 'US', types: ['country', 'political'] },
  ],
  location: { latitude: 40.001, longitude: -83 }, // ~111 m north
  types: ['pizza_restaurant', 'restaurant', 'food', 'point_of_interest', 'establishment'],
  primaryType: 'pizza_restaurant',
  primaryTypeDisplayName: { text: 'Pizza restaurant' },
  businessStatus: 'OPERATIONAL',
  rating: 4.5,
  userRatingCount: 321,
  priceLevel: 'PRICE_LEVEL_MODERATE',
  nationalPhoneNumber: '(614) 555-1234',
  internationalPhoneNumber: '+1 614-555-1234',
  currentOpeningHours: {
    openNow: true,
    periods: [{ open: { day: 1, hour: 11, minute: 0 }, close: { day: 1, hour: 22, minute: 30 } }],
  },
  ...overrides,
});

const search = (overrides: any = {}) =>
  googleProvider.search({ term: 'pizza', coordinates: origin, radiusMeters: 1600, ...overrides });

describe('googleProvider', () => {
  beforeEach(() => {
    mockPost.mockReset();
    mockHasKey.mockReturnValue(true);
  });

  it('has id google and cachePolicy no-store (Places terms forbid caching)', () => {
    expect(googleProvider.id).toBe('google');
    expect(googleProvider.cachePolicy).toBe('no-store');
  });

  it('sends a Text Search biased to the search circle with a field mask', async () => {
    mockPost.mockResolvedValue({ data: { places: [] } });
    await search();
    const [path, body, opts] = mockPost.mock.calls[0];
    expect(path).toBe('/places:searchText');
    expect(body.textQuery).toBe('pizza');
    expect(body.includedType).toBe('restaurant');
    expect(body.pageSize).toBe(20);
    expect(body.locationBias.circle).toEqual({ center: origin, radius: 1600 });
    expect(opts.headers['X-Goog-FieldMask']).toContain('places.currentOpeningHours');
    expect(opts.headers['X-Goog-FieldMask']).toContain('places.regularOpeningHours');
    // Photos are billed per render; they must not be requested.
    expect(opts.headers['X-Goog-FieldMask']).not.toContain('photos');
  });

  it('defaults an empty or whitespace term to "restaurants"', async () => {
    mockPost.mockResolvedValue({ data: { places: [] } });
    await search({ term: '   ' });
    expect(mockPost.mock.calls[0][1].textQuery).toBe('restaurants');
  });

  it('clamps the radius to the 50 km Places limit and to at least 1 m', async () => {
    mockPost.mockResolvedValue({ data: { places: [] } });
    await search({ radiusMeters: 80000 });
    await search({ radiusMeters: 0 });
    expect(mockPost.mock.calls[0][1].locationBias.circle.radius).toBe(50000);
    expect(mockPost.mock.calls[1][1].locationBias.circle.radius).toBe(1);
  });

  it('passes a term with injection-style characters through as plain JSON data', async () => {
    mockPost.mockResolvedValue({ data: { places: [] } });
    const term = `pizza'; DROP TABLE places;-- <script>alert(1)</script>`;
    await search({ term });
    expect(mockPost.mock.calls[0][1].textQuery).toBe(term);
  });

  it('maps a place into a Yelp-shaped BusinessProps', async () => {
    mockPost.mockResolvedValue({ data: { places: [place()] } });
    const [b] = await search();
    expect(b.id).toBe('google:ChIJ123');
    expect(b.name).toBe('Pie Shop');
    expect(b.rating).toBe(4.5);
    expect(b.review_count).toBe(321);
    expect(b.price).toBe('$$');
    expect(b.is_closed).toBe(false);
    expect(b.categories).toEqual([{ alias: 'pizza', title: 'Pizza restaurant' }]);
    expect(b.distance).toBeGreaterThan(100);
    expect(b.distance).toBeLessThan(125);
    expect(b.display_phone).toBe('(614) 555-1234');
    expect(b.phone).toBe('+16145551234');
    expect(b.location.address1).toBe('123 Main St');
    expect(b.location.display_address).toEqual(['123 Main St, Columbus, OH 43215, USA']);
    // No photo or Yelp link for Google results.
    expect(b.image_url).toBe('');
    expect(b.url).toBe('');
    expect(b.hours?.[0].is_open_now).toBe(true);
  });

  it('drops permanently and temporarily closed places', async () => {
    mockPost.mockResolvedValue({
      data: {
        places: [
          place({ id: 'a', businessStatus: 'CLOSED_PERMANENTLY' }),
          place({ id: 'b', businessStatus: 'CLOSED_TEMPORARILY' }),
          place({ id: 'c', businessStatus: undefined }),
        ],
      },
    });
    const out = await search();
    expect(out.map(b => b.id)).toEqual(['google:c']);
  });

  it('returns nothing for a closed-only page so the registry falls back', async () => {
    mockPost.mockResolvedValue({ data: { places: [place({ id: 'a', businessStatus: 'CLOSED_PERMANENTLY' })] } });
    expect(await search()).toEqual([]);
  });

  it('drops places outside the radius (locationBias is not a hard limit)', async () => {
    mockPost.mockResolvedValue({
      data: { places: [place({ id: 'near' }), place({ id: 'far', location: { latitude: 41, longitude: -83 } })] },
    });
    const out = await search();
    expect(out.map(b => b.id)).toEqual(['google:near']);
  });

  it('skips places missing id, name or numeric coordinates', async () => {
    mockPost.mockResolvedValue({
      data: {
        places: [
          null,
          place({ id: undefined }),
          place({ displayName: undefined }),
          place({ displayName: { text: '' } }),
          place({ location: { latitude: '40', longitude: -83 } }),
          place({ location: undefined }),
          place({ id: 'ok' }),
        ],
      },
    });
    const out = await search();
    expect(out.map(b => b.id)).toEqual(['google:ok']);
  });

  it('fills safe defaults when optional fields are absent', async () => {
    mockPost.mockResolvedValue({
      data: {
        places: [
          {
            id: 'bare',
            displayName: { text: 'Bare' },
            location: { latitude: 40, longitude: -83 },
            // Only a type is required, since non-food places are filtered out.
            types: ['restaurant'],
          },
        ],
      },
    });
    const [b] = await search();
    expect(b.rating).toBe(0);
    expect(b.review_count).toBe(0);
    expect(b.price).toBe('');
    expect(b.categories).toEqual([]);
    expect(b.hours).toBeUndefined();
    expect(b.phone).toBe('');
    expect(b.location.address1).toBe('');
    expect(b.location.display_address).toEqual([]);
    expect(b.distance).toBe(0);
  });

  it('maps an unknown price level to an empty string', async () => {
    mockPost.mockResolvedValue({ data: { places: [place({ priceLevel: 'PRICE_LEVEL_FREE' })] } });
    const [b] = await search();
    expect(b.price).toBe('');
  });

  it('returns [] when the response has no places array', async () => {
    mockPost.mockResolvedValue({ data: {} });
    expect(await search()).toEqual([]);
    mockPost.mockResolvedValue(undefined);
    expect(await search()).toEqual([]);
  });

  it('throws without calling the API when there are no coordinates', async () => {
    await expect(search({ coordinates: null, locationLabel: 'Columbus, OH' })).rejects.toThrow(/coordinates/);
    expect(mockPost).not.toHaveBeenCalled();
  });

  it('throws without calling the API when the API key is missing', async () => {
    mockHasKey.mockReturnValue(false);
    await expect(search()).rejects.toThrow(/GOOGLE_API_KEY/);
    expect(mockPost).not.toHaveBeenCalled();
  });

  it('propagates request failures so the registry can fall through', async () => {
    mockPost.mockRejectedValue(Object.assign(new Error('Request failed with status code 403'), { response: { status: 403 } }));
    await expect(search()).rejects.toThrow('403');
  });
});

describe('mapGoogleTypesToAliases', () => {
  it('drops generic types, maps overrides, strips _restaurant and dedupes', () => {
    expect(
      mapGoogleTypesToAliases([
        'restaurant',
        'food',
        'hamburger_restaurant',
        'indian_restaurant',
        'american_restaurant',
        'coffee_shop',
        'cafe',
        'thai_restaurant',
        'thai_restaurant',
        'bar',
      ]),
    ).toEqual(['burgers', 'indpak', 'tradamerican', 'coffee', 'cafes', 'thai', 'bars']);
  });

  it('drops service/fulfilment tags seen in live responses', () => {
    expect(
      mapGoogleTypesToAliases([
        'pizza_restaurant',
        'pizza_delivery',
        'meal_delivery',
        'food_delivery',
        'meal_takeaway',
        'catering_service',
        'shipping_service',
        'service',
        'food_store',
        'sports_bar',
      ]),
    ).toEqual(['pizza', 'sports_bar']);
  });

  it('handles undefined, empty and non-string entries', () => {
    expect(mapGoogleTypesToAliases(undefined)).toEqual([]);
    expect(mapGoogleTypesToAliases([])).toEqual([]);
    expect(mapGoogleTypesToAliases([null as any, 42 as any, 'sushi_restaurant'])).toEqual(['sushi']);
  });
});

describe('mapGoogleHours', () => {
  it('returns undefined when there are no hours or openNow is unknown', () => {
    expect(mapGoogleHours(undefined)).toBeUndefined();
    expect(mapGoogleHours(null)).toBeUndefined();
    expect(mapGoogleHours({ periods: [] })).toBeUndefined();
    expect(mapGoogleHours(undefined, { periods: [] })).toBeUndefined();
  });

  it('takes openNow from current hours but the weekly schedule from regular hours', () => {
    // Live shape: current hours start today at 00:00, so yesterday's overnight
    // period (Tue 11:00 → Wed 02:30) appears as a truncated Wed 00:00–02:30 slot.
    const current = {
      openNow: false,
      periods: [
        { open: { day: 3, hour: 0, minute: 0 }, close: { day: 3, hour: 2, minute: 30 } },
        { open: { day: 3, hour: 11, minute: 0 }, close: { day: 4, hour: 2, minute: 30 } },
      ],
    };
    const regular = {
      openNow: true,
      periods: [
        { open: { day: 2, hour: 11, minute: 0 }, close: { day: 3, hour: 2, minute: 30 } },
        { open: { day: 3, hour: 11, minute: 0 }, close: { day: 4, hour: 2, minute: 30 } },
      ],
    };
    const [h] = mapGoogleHours(current, regular)!;
    expect(h.is_open_now).toBe(false); // current wins (special hours)
    expect(h.open).toEqual([
      { day: 1, start: '1100', end: '0230', is_overnight: true },
      { day: 2, start: '1100', end: '0230', is_overnight: true },
    ]);
  });

  it('falls back to regular openNow and to current periods when one side is missing', () => {
    const periods = [{ open: { day: 1, hour: 9, minute: 0 }, close: { day: 1, hour: 17, minute: 0 } }];
    expect(mapGoogleHours(undefined, { openNow: true, periods })![0].is_open_now).toBe(true);
    expect(mapGoogleHours({ openNow: true, periods }, undefined)![0].open).toEqual([
      { day: 0, start: '0900', end: '1700', is_overnight: false },
    ]);
  });

  it('converts Sunday=0 days to Monday=0 and formats HHMM', () => {
    const [h] = mapGoogleHours({
      openNow: false,
      periods: [
        { open: { day: 0, hour: 9, minute: 5 }, close: { day: 0, hour: 17, minute: 0 } }, // Sunday
        { open: { day: 1, hour: 11, minute: 30 }, close: { day: 1, hour: 21, minute: 0 } }, // Monday
      ],
    })!;
    expect(h.is_open_now).toBe(false);
    expect(h.hours_type).toBe('REGULAR');
    expect(h.open).toEqual([
      { day: 6, start: '0905', end: '1700', is_overnight: false },
      { day: 0, start: '1130', end: '2100', is_overnight: false },
    ]);
  });

  it('flags periods that close on a later day as overnight', () => {
    const [h] = mapGoogleHours({
      openNow: true,
      periods: [{ open: { day: 5, hour: 18, minute: 0 }, close: { day: 6, hour: 2, minute: 0 } }],
    })!;
    expect(h.open).toEqual([{ day: 4, start: '1800', end: '0200', is_overnight: true }]);
  });

  it('expands an open-24/7 place (single period, no close) to every day', () => {
    const [h] = mapGoogleHours({ openNow: true, periods: [{ open: { day: 0, hour: 0, minute: 0 } }] })!;
    expect(h.open).toHaveLength(7);
    expect(h.open.every(o => o.start === '0000' && o.end === '2359' && !o.is_overnight)).toBe(true);
  });

  it('defaults missing hour/minute to 00 and skips malformed periods', () => {
    const [h] = mapGoogleHours({
      openNow: true,
      periods: [
        { open: { day: 2 }, close: { day: 2, hour: 12 } },
        { open: { day: 3, hour: 9 } }, // no close, but not the 24/7 shape (2 periods)
        null,
      ],
    })!;
    expect(h.open).toEqual([{ day: 1, start: '0000', end: '1200', is_overnight: false }]);
  });
});

describe('food-type filtering (includedType is only a bias)', () => {
  beforeEach(() => {
    mockPost.mockReset();
    mockHasKey.mockReturnValue(true);
  });

  it('drops non-food places Text Search returns alongside restaurants', async () => {
    mockPost.mockResolvedValue({
      data: {
        places: [
          place({ id: 'pizza' }),
          place({ id: 'hardware', types: ['hardware_store', 'store', 'point_of_interest', 'establishment'] }),
          place({ id: 'notypes', types: undefined }),
          place({ id: 'coffee', types: ['coffee_shop', 'cafe', 'store'] }),
          place({ id: 'bagels', types: ['bagel_shop', 'point_of_interest'] }),
        ],
      },
    });
    const out = await search();
    expect(out.map(b => b.id)).toEqual(['google:pizza', 'google:coffee', 'google:bagels']);
  });

  it('recognizes food types without relying on the restaurant tag', () => {
    expect(isFoodPlace(['steak_house'])).toBe(true);
    expect(isFoodPlace(['ice_cream_shop'])).toBe(true);
    // Bare `food` is on supermarkets too, so it isn't enough on its own.
    expect(isFoodPlace(['food', 'point_of_interest'])).toBe(false);
    expect(isFoodPlace(['gas_station', 'convenience_store'])).toBe(false);
    expect(isFoodPlace([])).toBe(false);
    expect(isFoodPlace(undefined)).toBe(false);
    // Prototype keys must not count as mapped food types.
    expect(isFoodPlace(['constructor', 'toString', '__proto__'])).toBe(false);
  });
});

describe('cuisine aliases reach the real dealbreaker filter', () => {
  const googleBusiness = async (types: string[]) => {
    mockPost.mockResolvedValue({ data: { places: [place({ types, primaryType: types[0] })] } });
    const [b] = await search();
    return b;
  };

  beforeEach(() => {
    mockPost.mockReset();
    mockHasKey.mockReturnValue(true);
  });

  it.each([
    ['fast_food_restaurant', 'hotdogs'],
    ['buffet_restaurant', 'buffets'],
    ['steak_house', 'steakhouses'],
    ['indian_restaurant', 'indpak'],
    ['hamburger_restaurant', 'burgers'],
    ['sushi_restaurant', 'sushi'],
  ])('a %s is excluded by the %s dealbreaker', async (type, dealbreaker) => {
    const b = await googleBusiness([type, 'restaurant', 'food']);
    expect(computeVisibleResults([b], initialFilters, [], [])).toHaveLength(1);
    expect(computeVisibleResults([b], initialFilters, [], [dealbreaker])).toHaveLength(0);
  });

  it('every Dealbreaker chip is reachable from some Google type', () => {
    const googleTypes = [
      'fast_food_restaurant', 'sushi_restaurant', 'buffet_restaurant', 'pizza_restaurant',
      'mexican_restaurant', 'chinese_restaurant', 'indian_restaurant', 'thai_restaurant',
      'italian_restaurant', 'hamburger_restaurant', 'seafood_restaurant', 'vegan_restaurant',
    ];
    const reachable = new Set(mapGoogleTypesToAliases(googleTypes));
    for (const { alias } of COMMON_CUISINES) expect(reachable).toContain(alias);
  });

  it('does not throw on a prototype-named type', () => {
    expect(mapGoogleTypesToAliases(['constructor', 'toString'])).toEqual(['constructor', 'toString']);
  });
});

describe('getGooglePlaceDetails', () => {
  beforeEach(() => {
    mockGet.mockReset();
    mockHasKey.mockReturnValue(true);
  });

  it('requests one place with a saved-row field mask and maps it', async () => {
    mockGet.mockResolvedValue({ data: place({ id: 'ChIJabc' }) });
    const b = await getGooglePlaceDetails('ChIJabc');
    const [path, config] = mockGet.mock.calls[0];
    expect(path).toBe('/places/ChIJabc');
    const mask: string = config.headers['X-Goog-FieldMask'];
    expect(mask.split(',')).toEqual(expect.arrayContaining(['id', 'displayName', 'rating', 'priceLevel', 'businessStatus']));
    // Details masks are not prefixed, and skip the hours/phone fields.
    expect(mask).not.toMatch(/places\.|OpeningHours|PhoneNumber|photos/);
    expect(b?.id).toBe('google:ChIJabc');
    expect(b?.name).toBe('Pie Shop');
    expect(b?.distance).toBe(0);
  });

  it('url-encodes the place id so it cannot change the request path', async () => {
    mockGet.mockResolvedValue({ data: place() });
    await getGooglePlaceDetails('../places:searchText?x=1');
    expect(mockGet.mock.calls[0][0]).toBe('/places/..%2Fplaces%3AsearchText%3Fx%3D1');
  });

  it('returns null when the response has no usable place', async () => {
    mockGet.mockResolvedValue({ data: {} });
    expect(await getGooglePlaceDetails('gone')).toBeNull();
  });

  it('throws without calling the API when the key is missing', async () => {
    mockHasKey.mockReturnValue(false);
    await expect(getGooglePlaceDetails('x')).rejects.toThrow(/GOOGLE_API_KEY/);
    expect(mockGet).not.toHaveBeenCalled();
  });
});

describe('Google address components', () => {
  beforeEach(() => {
    mockPost.mockReset();
    mockHasKey.mockReturnValue(true);
  });

  it('maps city, state, zip and country for saved-place search and map links', async () => {
    mockPost.mockResolvedValue({ data: { places: [place()] } });
    const [b] = await search();
    expect(b.location).toEqual(expect.objectContaining({
      address1: '123 Main St', city: 'Columbus', state: 'OH', zip_code: '43215', country: 'US',
    }));
  });

  it('falls back to postal_town and tolerates missing or malformed components', async () => {
    mockPost.mockResolvedValue({
      data: {
        places: [
          place({ id: 'uk', addressComponents: [{ longText: 'Bath', types: ['postal_town'] }] }),
          place({ id: 'none', addressComponents: undefined }),
          place({ id: 'junk', addressComponents: [null, { types: 'locality' }, { longText: 5, types: ['locality'] }] }),
        ],
      },
    });
    const out = await search();
    expect(out.map(b => b.location.city)).toEqual(['Bath', '', '']);
  });

  it('requests address components in both field masks', async () => {
    mockPost.mockResolvedValue({ data: { places: [] } });
    await search();
    expect(mockPost.mock.calls[0][2].headers['X-Goog-FieldMask']).toContain('places.addressComponents');
    mockGet.mockReset();
    mockGet.mockResolvedValue({ data: place() });
    await getGooglePlaceDetails('x');
    expect(mockGet.mock.calls[0][1].headers['X-Goog-FieldMask'].split(',')).toContain('addressComponents');
  });
});

describe('retail places Google tags as food', () => {
  beforeEach(() => {
    mockPost.mockReset();
    mockHasKey.mockReturnValue(true);
  });

  it('drops supermarkets, convenience stores and gas stations, even with a deli or bakery tag', async () => {
    mockPost.mockResolvedValue({
      data: {
        places: [
          place({ id: 'kroger', primaryType: 'supermarket', types: ['supermarket', 'grocery_store', 'food_store', 'food', 'store', 'deli', 'bakery'] }),
          place({ id: 'quickmart', primaryType: 'convenience_store', types: ['convenience_store', 'food', 'store'] }),
          place({ id: 'shell', primaryType: 'gas_station', types: ['gas_station', 'convenience_store', 'food'] }),
          place({ id: 'pizza' }),
        ],
      },
    });
    const out = await search();
    expect(out.map(b => b.id)).toEqual(['google:pizza']);
  });

  it('keeps a restaurant whose primary type is a food type even if it also lists store', () => {
    expect(isFoodPlace(['bakery', 'store', 'food'], 'bakery')).toBe(true);
    expect(isFoodPlace(['restaurant', 'store'], undefined)).toBe(true);
  });
});

describe('cuisine titles', () => {
  beforeEach(() => {
    mockPost.mockReset();
    mockHasKey.mockReturnValue(true);
  });

  it('labels each alias once, with chip/category names instead of raw aliases', async () => {
    mockPost.mockResolvedValue({
      data: {
        places: [
          place({
            primaryType: 'hamburger_restaurant',
            primaryTypeDisplayName: { text: 'Hamburger restaurant' },
            types: ['hamburger_restaurant', 'fast_food_restaurant', 'indian_restaurant', 'sports_bar', 'restaurant', 'food'],
          }),
        ],
      },
    });
    const [b] = await search();
    expect(b.categories).toEqual([
      { alias: 'burgers', title: 'Hamburger restaurant' },
      { alias: 'hotdogs', title: 'Fast Food' },
      { alias: 'indpak', title: 'Indian' },
      { alias: 'sports_bar', title: 'Sports bar' },
    ]);
    const titles = b.categories.map(c => c.title);
    expect(new Set(titles).size).toBe(titles.length);
  });

  it('humanizes unknown aliases and tolerates empty input', () => {
    expect(aliasTitle('pizza')).toBe('Pizza');
    expect(aliasTitle('steakhouses')).toBe('Steakhouses');
    expect(aliasTitle('korean_bbq')).toBe('Korean bbq');
    expect(aliasTitle('')).toBe('');
  });
});

