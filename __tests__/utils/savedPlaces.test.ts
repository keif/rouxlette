import {
  businessToSavedItem,
  canStoreContent,
  fillHistory,
  fillSavedItems,
  needsDetails,
  toStorableHistory,
  toStorableSavedItems,
} from '../../utils/savedPlaces';
import { appReducer as reducer, fillSavedPlaces } from '../../context/reducer';
import { initialAppState } from '../../context/state';

const business = (id: string, name = 'Pie Shop'): any => ({
  id,
  name,
  categories: [{ alias: 'pizza', title: 'Pizza' }],
  image_url: 'https://img/x.jpg',
  rating: 4.5,
  price: '$$',
  is_closed: false,
  location: { city: 'Columbus', address1: '123 Main St' },
  coordinates: { latitude: 40, longitude: -83 },
});

const full = (id: string, name = 'Pie Shop') => businessToSavedItem(business(id, name), 1000);

describe('savedPlaces storage policy', () => {
  it('only OSM content may be stored', () => {
    expect(canStoreContent('osm:node/1')).toBe(true);
    expect(canStoreContent('google:ChIJ1')).toBe(false);
    expect(canStoreContent('yelp-biz-id')).toBe(false);
    expect(canStoreContent('')).toBe(false);
    expect(canStoreContent(undefined as any)).toBe(false);
  });

  it('strips Google and Yelp entries to id + addedAt and keeps OSM content', () => {
    const out = toStorableSavedItems([full('google:ChIJ1'), full('yelp-1'), full('osm:node/1')]);
    expect(out[0]).toEqual({ id: 'google:ChIJ1', name: '', categories: [], addedAt: 1000 });
    expect(out[1]).toEqual({ id: 'yelp-1', name: '', categories: [], addedAt: 1000 });
    expect(out[2]).toEqual(full('osm:node/1'));
    // No provider content survives in the serialized form.
    const json = JSON.stringify(out.slice(0, 2));
    expect(json).not.toMatch(/Pie Shop|Columbus|123 Main|img|4\.5|\$\$/);
  });

  it('treats non-array input as empty', () => {
    expect(toStorableSavedItems(null as any)).toEqual([]);
    expect(toStorableHistory(undefined as any)).toEqual([]);
  });

  it('strips history names but keeps the user context', () => {
    const context = { searchTerm: 'pizza', locationText: 'Columbus', coords: { latitude: 1, longitude: 2 } };
    const out = toStorableHistory([
      { id: 'h1', businessId: 'google:ChIJ1', name: 'Pie Shop', selectedAt: 5, source: 'spin', context },
      { id: 'h2', businessId: 'osm:node/1', name: 'OSM Diner', selectedAt: 6, source: 'manual' },
    ]);
    expect(out[0]).toEqual({ id: 'h1', businessId: 'google:ChIJ1', name: '', selectedAt: 5, source: 'spin', context });
    expect(out[1].name).toBe('OSM Diner');
  });

  it('needsDetails is true only for stripped Google/Yelp stubs', () => {
    expect(needsDetails({ id: 'google:1', name: '' })).toBe(true);
    expect(needsDetails({ id: 'yelp-1', name: '' })).toBe(true);
    expect(needsDetails({ id: 'google:1', name: 'Pie Shop' })).toBe(false);
    expect(needsDetails({ id: 'osm:node/1', name: '' })).toBe(false);
    expect(needsDetails({ id: '', name: '' })).toBe(false);
    expect(needsDetails({ name: '' }, 'google:1')).toBe(true);
  });

  it('fills stubs, keeps addedAt, and returns the same array when nothing matched', () => {
    const stubs = toStorableSavedItems([full('google:1'), full('yelp-1')]);
    const byId = new Map([['google:1', business('google:1', 'Fresh Name')]]);
    const filled = fillSavedItems(stubs, byId);
    expect(filled[0].name).toBe('Fresh Name');
    expect(filled[0].addedAt).toBe(1000);
    expect(filled[1]).toBe(stubs[1]);
    expect(fillSavedItems(stubs, new Map())).toBe(stubs);
  });

  it('does not overwrite entries that already have content', () => {
    const items = [full('google:1', 'Session Name')];
    expect(fillSavedItems(items, new Map([['google:1', business('google:1', 'Other')]]))).toBe(items);
  });

  it('fills every history row for the same place', () => {
    const rows: any[] = [
      { id: 'h1', businessId: 'google:1', name: '', selectedAt: 1, source: 'spin' },
      { id: 'h2', businessId: 'google:1', name: '', selectedAt: 2, source: 'spin' },
      { id: 'h3', businessId: 'yelp-1', name: '', selectedAt: 3, source: 'spin' },
    ];
    const out = fillHistory(rows, new Map([['google:1', business('google:1')]]));
    expect(out.map(r => r.name)).toEqual(['Pie Shop', 'Pie Shop', '']);
  });

  it('keeps hostile names as plain data', () => {
    const name = '<script>alert(1)</script>\'; DROP TABLE favorites;--';
    const [item] = fillSavedItems(toStorableSavedItems([full('google:1')]), new Map([['google:1', business('google:1', name)]]));
    expect(item.name).toBe(name);
  });
});

describe('FillSavedPlaces reducer', () => {
  it('fills favorites, blocked and history in one pass', () => {
    const state = {
      ...initialAppState,
      favorites: toStorableSavedItems([full('google:1')]),
      blocked: toStorableSavedItems([full('yelp-1')]),
      history: [{ id: 'h1', businessId: 'google:1', name: '', selectedAt: 1, source: 'spin' as const }],
    };
    const next = reducer(state, fillSavedPlaces([business('google:1', 'G'), business('yelp-1', 'Y')]));
    expect(next.favorites[0].name).toBe('G');
    expect(next.blocked[0].name).toBe('Y');
    expect(next.history[0].name).toBe('G');
  });

  it('returns the same state when nothing changes', () => {
    const state = { ...initialAppState, favorites: [full('google:1')] };
    expect(reducer(state, fillSavedPlaces([]))).toBe(state);
    expect(reducer(state, fillSavedPlaces([business('google:1', 'Other')]))).toBe(state);
    expect(reducer(state, fillSavedPlaces([null as any, { name: 'no id' } as any]))).toBe(state);
  });

describe('untrusted stored rows', () => {
  it('drops null and non-object rows instead of throwing', () => {
    const good = { id: 'h1', businessId: 'google:1', name: 'X', selectedAt: 1, source: 'spin' as const };
    expect(toStorableHistory([null, 'junk', 42, good] as any)).toEqual([{ ...good, name: '' }]);
    expect(toStorableSavedItems([undefined, full('osm:node/1')] as any)).toEqual([full('osm:node/1')]);
  });

  it('drops rows with a missing, empty or non-string id', () => {
    const bad = [{ name: 'x' }, { id: '' }, { id: 42 }, { id: null }];
    expect(toStorableSavedItems([...bad, full('yelp-1')] as any).map(i => i.id)).toEqual(['yelp-1']);
    const h = (businessId: any) => ({ id: 'h', businessId, name: 'X', selectedAt: 1, source: 'spin' });
    expect(toStorableHistory([h(undefined), h(7), h(''), h('osm:node/1')] as any).map(i => i.businessId)).toEqual(['osm:node/1']);
  });
});
});
