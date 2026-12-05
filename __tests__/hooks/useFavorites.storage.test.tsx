/**
 * Favorites persist ID-only for Google/Yelp (provider caching terms). Entries
 * saved before that change are stripped on load and rewritten.
 */
import React from 'react';
import { renderHook, waitFor } from '@testing-library/react-native';
import { RootContext } from '../../context/RootContext';
import { ActionType } from '../../context/actions';
import { useFavorites } from '../../hooks/useFavorites';

const mockStorage = { getItem: jest.fn(), setItem: jest.fn(async (_key: string, _value: any) => {}) };
jest.mock('../../hooks/usePersistentStorage', () => ({ __esModule: true, default: () => mockStorage }));

const legacy = [
  { id: 'google:1', name: 'Pie Shop', categories: ['pizza'], rating: 4.5, price: '$$', location: { city: 'Columbus' }, addedAt: 1 },
  { id: 'osm:node/9', name: 'OSM Diner', categories: ['diners'], addedAt: 2 },
];

it('strips provider content on load and rewrites storage ID-only', async () => {
  mockStorage.getItem.mockResolvedValue(legacy);
  let state: any = { favorites: [] };
  const dispatch = jest.fn((action: any) => {
    if (action.type === ActionType.HydrateFavorites) state = { favorites: action.payload.favorites };
  });
  const wrapper = ({ children }: any) => (
    <RootContext.Provider value={{ state, dispatch }}>{children}</RootContext.Provider>
  );
  const { rerender } = renderHook(() => useFavorites(), { wrapper });

  await waitFor(() => expect(dispatch).toHaveBeenCalled());
  const hydrated = dispatch.mock.calls[0][0].payload.favorites;
  expect(hydrated[0]).toEqual({ id: 'google:1', name: '', categories: [], addedAt: 1 });
  expect(hydrated[1]).toEqual(legacy[1]);

  rerender({});
  await waitFor(() => expect(mockStorage.setItem).toHaveBeenCalled());
  const [, written] = mockStorage.setItem.mock.calls[mockStorage.setItem.mock.calls.length - 1];
  expect(JSON.stringify(written)).not.toMatch(/Pie Shop|Columbus|4\.5/);
  expect((written as any)[1].name).toBe('OSM Diner');
});
