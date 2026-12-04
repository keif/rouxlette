const mockGet = jest.fn();
jest.mock('axios', () => ({
  __esModule: true,
  default: {
    create: () => ({
      get: (...args: any[]) => mockGet(...args),
      interceptors: { request: { use: jest.fn() }, response: { use: jest.fn() } },
    }),
  },
}));

import { getBusinessDetails } from '../../api/yelp';

beforeEach(() => mockGet.mockReset().mockResolvedValue({ data: { id: 'x' } }));

describe('getBusinessDetails', () => {
  it('requests a normal Yelp id unchanged', async () => {
    await getBusinessDetails('gary-danko-san-francisco');
    expect(mockGet).toHaveBeenCalledWith('/businesses/gary-danko-san-francisco');
  });

  it('encodes a stored id so it cannot change the request path', async () => {
    await getBusinessDetails('../businesses/search?term=x');
    expect(mockGet).toHaveBeenCalledWith('/businesses/..%2Fbusinesses%2Fsearch%3Fterm%3Dx');
  });
});
