import axios from 'axios';
import { GOOGLE_API_KEY } from '@env';

// Places API (New). Auth is the X-Goog-Api-Key header (never a query param, so
// the key stays out of logged URLs). The project must have "Places API (New)"
// enabled for GOOGLE_API_KEY, in addition to the Geocoding API it already uses.
const googlePlaces = axios.create({
  baseURL: 'https://places.googleapis.com/v1',
  headers: {
    'Content-Type': 'application/json',
    'X-Goog-Api-Key': GOOGLE_API_KEY ?? '',
  },
  timeout: 10000,
});

export const hasGooglePlacesKey = (): boolean => !!GOOGLE_API_KEY;

export default googlePlaces;
