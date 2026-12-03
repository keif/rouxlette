import { RestaurantProvider } from './types';
import { yelpProvider } from './yelpProvider';
import { osmProvider } from './osmProvider';
import { googleProvider } from './googleProvider';

// Priority order: Google Places primary (pay-per-use, no monthly minimum), then
// Yelp, then OpenStreetMap. A provider that throws or returns nothing falls through.
export const DEFAULT_PROVIDERS: RestaurantProvider[] = [googleProvider, yelpProvider, osmProvider];

export { searchRestaurants } from './registry';
export * from './types';
