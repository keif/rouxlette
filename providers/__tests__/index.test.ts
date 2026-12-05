const load = (mock: boolean) => {
  let ids: string[] = [];
  jest.isolateModules(() => {
    jest.doMock('../../api/yelp', () => ({ __esModule: true, default: {}, useMockData: mock }));
    jest.doMock('../yelpProvider', () => ({ yelpProvider: { id: 'yelp' } }));
    jest.doMock('../osmProvider', () => ({ osmProvider: { id: 'osm' } }));
    jest.doMock('../googleProvider', () => ({ googleProvider: { id: 'google' } }));
    jest.doMock('../registry', () => ({ searchRestaurants: jest.fn() }));
    ids = require('../index').DEFAULT_PROVIDERS.map((p: { id: string }) => p.id);
  });
  return ids;
};

describe('DEFAULT_PROVIDERS', () => {
  it('tries Google, then Yelp, then OSM', () => {
    expect(load(false)).toEqual(['google', 'yelp', 'osm']);
  });

  it('uses only the Yelp fixtures in dev mock mode, so no live requests go out', () => {
    expect(load(true)).toEqual(['yelp']);
  });
});
