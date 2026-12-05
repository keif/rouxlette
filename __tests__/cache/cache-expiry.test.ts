/**
 * Yelp content may be cached for at most 24 hours, so search-cache entries
 * carry a timestamp and expire.
 */
import { renderHook, act } from '@testing-library/react-native';
import useResultsPersistence, { CACHE_TTL_MS } from '../../hooks/useResultsPersistence';

const mockAS = {
  getAllKeys: jest.fn(),
  multiGet: jest.fn(),
  multiRemove: jest.fn(),
};
jest.mock('@react-native-async-storage/async-storage', () => ({ __esModule: true, default: mockAS }));

const mockStorage = { getItem: jest.fn(), setItem: jest.fn(), deleteItem: jest.fn(), getAllItems: jest.fn(() => []) };
jest.mock('../../hooks/usePersistentStorage', () => jest.fn(() => mockStorage));

const biz = { id: 'yelp-1', name: 'Pie Shop', coordinates: { latitude: 40, longitude: -83 } };
const NOW = 1_800_000_000_000;

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(Date, 'now').mockReturnValue(NOW);
});
afterEach(() => jest.restoreAllMocks());

const read = async (raw: any, byKey = false) => {
  mockStorage.getItem.mockResolvedValue(raw);
  const { result } = renderHook(() => useResultsPersistence());
  let out: any;
  await act(async () => {
    out = byKey
      ? await result.current.getCachedResultsByKey('v2:search:x:pizza')
      : await result.current.getCachedResults('Columbus', 'pizza');
  });
  return out;
};

describe('search cache expiry', () => {
  it.each([false, true])('serves an entry younger than 24h (byKey=%s)', async byKey => {
    expect(await read({ cachedAt: NOW - CACHE_TTL_MS + 1000, businesses: [biz] }, byKey)).toEqual([biz]);
    expect(mockStorage.deleteItem).not.toHaveBeenCalled();
  });

  it.each([
    ['exactly 24h old', { cachedAt: NOW - CACHE_TTL_MS, businesses: [biz] }],
    ['a week old', { cachedAt: NOW - 7 * CACHE_TTL_MS, businesses: [biz] }],
    ['a legacy bare array with no timestamp', [biz]],
    ['a future timestamp', { cachedAt: NOW + 60_000, businesses: [biz] }],
    ['a non-numeric timestamp', { cachedAt: 'yesterday', businesses: [biz] }],
    ['a NaN timestamp', { cachedAt: NaN, businesses: [biz] }],
    ['missing businesses', { cachedAt: NOW }],
  ])('treats %s as a miss and deletes it', async (_label, raw) => {
    expect(await read(raw)).toBeNull();
    expect(mockStorage.deleteItem).toHaveBeenCalledWith('v2:search:columbus:pizza');
  });

  it('returns null without deleting on a plain miss', async () => {
    expect(await read(null)).toBeNull();
    expect(mockStorage.deleteItem).not.toHaveBeenCalled();
  });

  it.each([false, true])('writes entries with the current timestamp (byKey=%s)', async byKey => {
    const { result } = renderHook(() => useResultsPersistence());
    await act(async () => {
      if (byKey) await result.current.cacheResultsByKey('v2:search:x:pizza', [biz as any]);
      else await result.current.cacheResults('Columbus', 'pizza', [biz as any]);
    });
    expect(mockStorage.setItem).toHaveBeenCalledWith(expect.stringContaining(':search:'), { cachedAt: NOW, businesses: [biz] });
  });

  it('returns a stable object so consumer effects do not reset every render', () => {
    const { result, rerender } = renderHook(() => useResultsPersistence());
    const first = result.current;
    rerender({});
    expect(result.current).toBe(first);
  });
});

describe('clearOldCache', () => {
  const run = async (hours?: number) => {
    const { result } = renderHook(() => useResultsPersistence());
    await act(async () => {
      await result.current.clearOldCache(hours);
    });
  };
  const entry = (ageMs: number) => JSON.stringify({ cachedAt: NOW - ageMs, businesses: [biz] });

  it('removes expired, legacy and unparseable search entries and keeps fresh ones', async () => {
    mockAS.getAllKeys.mockResolvedValue([
      '@roux:v2:search:a:pizza', '@roux:v2:search:b:pizza', '@roux:v2:search:c:pizza',
      '@roux:v2:search:d:pizza', '@roux:storage:favorites:v1', 'other:search:x',
    ]);
    mockAS.multiGet.mockResolvedValue([
      ['@roux:v2:search:a:pizza', entry(60_000)],
      ['@roux:v2:search:b:pizza', entry(CACHE_TTL_MS + 1)],
      ['@roux:v2:search:c:pizza', JSON.stringify([biz])],
      ['@roux:v2:search:d:pizza', '{not json'],
    ]);
    await run();
    // Only @roux search keys are inspected; favorites and foreign keys are untouched.
    expect(mockAS.multiGet).toHaveBeenCalledWith([
      '@roux:v2:search:a:pizza', '@roux:v2:search:b:pizza', '@roux:v2:search:c:pizza', '@roux:v2:search:d:pizza',
    ]);
    expect(mockAS.multiRemove).toHaveBeenCalledWith([
      '@roux:v2:search:b:pizza', '@roux:v2:search:c:pizza', '@roux:v2:search:d:pizza',
    ]);
  });

  it('honours a shorter max age but never keeps longer than 24h', async () => {
    mockAS.getAllKeys.mockResolvedValue(['@roux:v2:search:a:pizza']);
    mockAS.multiGet.mockResolvedValue([['@roux:v2:search:a:pizza', entry(2 * 60 * 60 * 1000)]]);
    await run(1);
    expect(mockAS.multiRemove).toHaveBeenCalledWith(['@roux:v2:search:a:pizza']);

    mockAS.multiRemove.mockClear();
    mockAS.multiGet.mockResolvedValue([['@roux:v2:search:a:pizza', entry(CACHE_TTL_MS + 1)]]);
    await run(48);
    expect(mockAS.multiRemove).toHaveBeenCalledWith(['@roux:v2:search:a:pizza']);
  });

  it('does nothing when there are no search entries, and survives storage errors', async () => {
    mockAS.getAllKeys.mockResolvedValue(['@roux:storage:favorites:v1']);
    await run();
    expect(mockAS.multiGet).not.toHaveBeenCalled();
    expect(mockAS.multiRemove).not.toHaveBeenCalled();

    mockAS.getAllKeys.mockRejectedValue(new Error('disk'));
    await expect(run()).resolves.toBeUndefined();
  });
});
