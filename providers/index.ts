import { RestaurantProvider } from './types';
import { yelpProvider } from './yelpProvider';
import { osmProvider } from './osmProvider';
import { googleProvider } from './googleProvider';
import { useMockData } from '../api/yelp';

// Priority order: Google Places primary (pay-per-use, no monthly minimum), then
// Yelp, then OpenStreetMap. A provider that throws or returns nothing falls through.
// Dev mock mode (DEV_USE_MOCK) uses only the Yelp fixtures: no live, billed requests.
export const DEFAULT_PROVIDERS: RestaurantProvider[] = useMockData
  ? [yelpProvider]
  : [googleProvider, yelpProvider, osmProvider];

export { searchRestaurants } from './registry';
export * from './types';
