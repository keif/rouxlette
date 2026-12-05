import React from 'react';
import { renderHook, act, waitFor } from '@testing-library/react-native';
import { RootContext } from '../../context/RootContext';
import { ActionType } from '../../context/actions';
import { useSavedPlaceDetails, resetSavedPlaceDetailsSession, getLoadedPlace, rememberPlace } from '../../hooks/useSavedPlaceDetails';

const mockGoogleDetails = jest.fn();
jest.mock('../../providers/googleProvider', () => ({
  getGooglePlaceDetails: (...args: any[]) => mockGoogleDetails(...args),
}));
const mockYelpDetails = jest.fn();
jest.mock('../../api/yelp', () => ({
  __esModule: true,
  default: {},
  getBusinessDetails: (...args: any[]) => mockYelpDetails(...args),
}));

const dispatch = jest.fn();
const wrapper = ({ children }: { children: React.ReactNode }) => (
  <RootContext.Provider value={{ state: {} as any, dispatch }}>{children}</RootContext.Provider>
);

const filledIds = () =>
  dispatch.mock.calls
    .filter(([a]) => a.type === ActionType.FillSavedPlaces)
    .flatMap(([a]) => a.payload.businesses.map((b: any) => b.id));

beforeEach(() => {
  jest.clearAllMocks();
  resetSavedPlaceDetailsSession();
  mockGoogleDetails.mockImplementation(async (placeId: string) => ({ id: `google:${placeId}`, name: `G ${placeId}` }));
  mockYelpDetails.mockImplementation(async (id: string) => ({ id, name: `Y ${id}` }));
});

describe('useSavedPlaceDetails', () => {
  it('reloads Google and Yelp ids and fills them into state', async () => {
    renderHook(() => useSavedPlaceDetails(['google:abc', 'yelp-1']), { wrapper });
    await waitFor(() => expect(filledIds()).toEqual(['google:abc', 'yelp-1']));
    expect(mockGoogleDetails).toHaveBeenCalledWith('abc');
    expect(mockYelpDetails).toHaveBeenCalledWith('yelp-1');
  });

  it('requests each id once per session, across remounts and duplicates', async () => {
    const first = renderHook(() => useSavedPlaceDetails(['google:abc', 'google:abc']), { wrapper });
    await waitFor(() => expect(filledIds()).toEqual(['google:abc']));
    first.unmount();
    renderHook(() => useSavedPlaceDetails(['google:abc']), { wrapper });
    await act(async () => {});
    expect(mockGoogleDetails).toHaveBeenCalledTimes(1);
  });

  it('never calls a provider for ids it cannot reload (osm)', async () => {
    const { result } = renderHook(() => useSavedPlaceDetails(['osm:node/1']), { wrapper });
    await waitFor(() => expect(result.current.failedIds.has('osm:node/1')).toBe(true));
    expect(mockGoogleDetails).not.toHaveBeenCalled();
    expect(mockYelpDetails).not.toHaveBeenCalled();
  });

  it('reports failures (error or missing place) without filling, and retry recovers', async () => {
    mockGoogleDetails.mockRejectedValueOnce(new Error('offline'));
    mockYelpDetails.mockResolvedValueOnce(null);
    const { result } = renderHook(() => useSavedPlaceDetails(['google:abc', 'yelp-1']), { wrapper });
    await waitFor(() => expect([...result.current.failedIds].sort()).toEqual(['google:abc', 'yelp-1']));
    expect(filledIds()).toEqual([]);

    await act(async () => result.current.retry('google:abc'));
    await waitFor(() => expect(result.current.failedIds.has('google:abc')).toBe(false));
    expect(filledIds()).toEqual(['google:abc']);
    expect(result.current.failedIds.has('yelp-1')).toBe(true);
  });

  it('shows earlier failures on a fresh mount instead of loading forever', async () => {
    mockGoogleDetails.mockRejectedValueOnce(new Error('offline'));
    const first = renderHook(() => useSavedPlaceDetails(['google:abc']), { wrapper });
    await waitFor(() => expect(first.result.current.failedIds.has('google:abc')).toBe(true));
    first.unmount();
    const { result } = renderHook(() => useSavedPlaceDetails(['google:abc']), { wrapper });
    expect(result.current.failedIds.has('google:abc')).toBe(true);
    expect(mockGoogleDetails).toHaveBeenCalledTimes(1);
  });

  it('keys the filled business by the saved id, not the response id', async () => {
    mockYelpDetails.mockResolvedValueOnce({ id: 'some-other-id', name: 'Moved' });
    renderHook(() => useSavedPlaceDetails(['yelp-1']), { wrapper });
    await waitFor(() => expect(filledIds()).toEqual(['yelp-1']));
  });

  it('batches requests so a long list never fires all at once', async () => {
    let inFlight = 0;
    let peak = 0;
    mockYelpDetails.mockImplementation(async (id: string) => {
      inFlight++;
      peak = Math.max(peak, inFlight);
      await new Promise(r => setTimeout(r, 1));
      inFlight--;
      return { id, name: id };
    });
    const ids = Array.from({ length: 12 }, (_, i) => `yelp-${i}`);
    renderHook(() => useSavedPlaceDetails(ids), { wrapper });
    await waitFor(() => expect(filledIds()).toHaveLength(12));
    expect(peak).toBeLessThanOrEqual(5);
  });

  it('does not refetch queued ids when the pending list shrinks mid-load', async () => {
    mockYelpDetails.mockImplementation(async (id: string) => {
      await new Promise(r => setTimeout(r, 1));
      return { id, name: id };
    });
    const ids = Array.from({ length: 12 }, (_, i) => `yelp-${i}`);
    // Mirror the screens: the pending list drops ids as each batch fills.
    const { rerender } = renderHook(({ list }: { list: string[] }) => useSavedPlaceDetails(list), { wrapper, initialProps: { list: ids } });
    await waitFor(() => expect(filledIds().length).toBeGreaterThanOrEqual(5));
    rerender({ list: ids.filter(id => !filledIds().includes(id)) });
    await waitFor(() => expect(filledIds()).toHaveLength(12));
    expect(mockYelpDetails).toHaveBeenCalledTimes(12);
  });

  it('keeps reloaded details in memory for opening a saved row', async () => {
    mockGoogleDetails.mockResolvedValueOnce({ id: 'google:abc', name: 'G', location: { address1: '1 Real St' } });
    renderHook(() => useSavedPlaceDetails(['google:abc']), { wrapper });
    await waitFor(() => expect(getLoadedPlace('google:abc')?.name).toBe('G'));
    expect(getLoadedPlace('google:abc')?.location.address1).toBe('1 Real St');
    resetSavedPlaceDetailsSession();
    expect(getLoadedPlace('google:abc')).toBeUndefined();
  });

  it('refills a stub that reappears after loading, without a new request', async () => {
    const first = renderHook(() => useSavedPlaceDetails(['google:abc']), { wrapper });
    await waitFor(() => expect(filledIds()).toEqual(['google:abc']));
    first.unmount();
    dispatch.mockClear();
    // e.g. another useHistory consumer re-hydrated the stripped stub from storage.
    renderHook(() => useSavedPlaceDetails(['google:abc']), { wrapper });
    await waitFor(() => expect(filledIds()).toEqual(['google:abc']));
    expect(mockGoogleDetails).toHaveBeenCalledTimes(1);
  });

  it('shows a failure on every mounted screen, not just the one that requested it', async () => {
    let reject!: (e: Error) => void;
    mockGoogleDetails.mockImplementationOnce(() => new Promise((_, r) => { reject = r; }));
    const favorites = renderHook(() => useSavedPlaceDetails(['google:abc']), { wrapper });
    const history = renderHook(() => useSavedPlaceDetails(['google:abc']), { wrapper });
    await act(async () => reject(new Error('offline')));
    await waitFor(() => expect(favorites.result.current.failedIds.has('google:abc')).toBe(true));
    expect(history.result.current.failedIds.has('google:abc')).toBe(true);
    expect(mockGoogleDetails).toHaveBeenCalledTimes(1);

    // A retry from one screen clears the failure everywhere once it loads.
    await act(async () => history.result.current.retry('google:abc'));
    await waitFor(() => expect(favorites.result.current.failedIds.has('google:abc')).toBe(false));
  });

  it('ignores repeated taps while a request is still running', async () => {
    let resolve!: (b: any) => void;
    mockYelpDetails.mockImplementationOnce(() => new Promise(r => { resolve = r; }));
    const { result } = renderHook(() => useSavedPlaceDetails([]), { wrapper });
    await act(async () => {
      result.current.retry('yelp-old');
      result.current.retry('yelp-old');
      result.current.retry('yelp-old');
    });
    expect(mockYelpDetails).toHaveBeenCalledTimes(1);
    await act(async () => resolve({ id: 'yelp-old', name: 'Old' }));
    await waitFor(() => expect(filledIds()).toEqual(['yelp-old']));
    // Once loaded, a new tap refills from memory instead of paying again.
    dispatch.mockClear();
    await act(async () => result.current.retry('yelp-old'));
    expect(mockYelpDetails).toHaveBeenCalledTimes(1);
    expect(filledIds()).toEqual(['yelp-old']);
  });

  it('requests again on a tap after a failure', async () => {
    mockYelpDetails.mockRejectedValueOnce(new Error('offline'));
    const { result } = renderHook(() => useSavedPlaceDetails([]), { wrapper });
    await act(async () => result.current.retry('yelp-old'));
    await waitFor(() => expect(result.current.failedIds.has('yelp-old')).toBe(true));
    await act(async () => result.current.retry('yelp-old'));
    await waitFor(() => expect(filledIds()).toEqual(['yelp-old']));
    expect(mockYelpDetails).toHaveBeenCalledTimes(2);
  });

  it('remembers a place picked this session without any request', () => {
    rememberPlace({ id: 'google:new', name: 'Just Picked', location: { address1: '9 Real Rd' } } as any);
    rememberPlace(null as any);
    rememberPlace({ name: 'no id' } as any);
    expect(getLoadedPlace('google:new')?.location.address1).toBe('9 Real Rd');
    expect(mockGoogleDetails).not.toHaveBeenCalled();
  });

  it('fills a remembered place from memory when its stub shows up, without a request', async () => {
    rememberPlace({ id: 'google:new', name: 'Just Picked' } as any);
    renderHook(() => useSavedPlaceDetails(['google:new']), { wrapper });
    await waitFor(() => expect(filledIds()).toEqual(['google:new']));
    await act(async () => {});
    expect(mockGoogleDetails).not.toHaveBeenCalled();
  });
});
