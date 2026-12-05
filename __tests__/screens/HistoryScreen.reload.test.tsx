import React from 'react';
import { render, fireEvent } from '@testing-library/react-native';
import { RootContext } from '../../context/RootContext';
import { initialAppState } from '../../context/state';
import { ActionType } from '../../context/actions';
import HistoryScreen from '../../screens/HistoryScreen';

// SafeAreaProvider renders nothing without native metrics under Jest.
jest.mock('react-native-safe-area-context', () => {
  const { View } = require('react-native');
  return { SafeAreaProvider: View, SafeAreaView: View, useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) };
});

let mockHistory: any[] = [];
jest.mock('../../hooks/useHistory', () => ({
  useHistory: () => ({ sortedHistory: mockHistory, clearHistory: jest.fn() }),
}));
const mockUseSaved = jest.fn((_ids: string[]) => ({ failedIds: new Set<string>(), retry: jest.fn() }));
const mockLoaded = new Map<string, any>();
jest.mock('../../hooks/useSavedPlaceDetails', () => ({
  useSavedPlaceDetails: (ids: string[]) => mockUseSaved(ids),
  getLoadedPlace: (id: string) => mockLoaded.get(id),
}));

const row = (i: number, businessId: string, name = '') => ({
  id: `h${i}`, businessId, name, selectedAt: 1000 - i, source: 'spin',
  context: { locationText: 'Search Town', coords: { latitude: 1, longitude: 1 } },
});
const dispatch = jest.fn();
const renderScreen = () =>
  render(
    <RootContext.Provider value={{ state: initialAppState, dispatch }}>
      <HistoryScreen />
    </RootContext.Provider>,
  );
const lastIds = () => mockUseSaved.mock.calls[mockUseSaved.mock.calls.length - 1][0];

beforeEach(() => {
  jest.clearAllMocks();
  mockLoaded.clear();
});

describe('HistoryScreen reload window', () => {
  it('auto-loads only the 25 most recent distinct places', () => {
    mockHistory = [row(0, 'google:dup'), row(1, 'google:dup'), ...Array.from({ length: 40 }, (_, i) => row(i + 2, `google:${i}`))];
    renderScreen();
    expect(lastIds()).toHaveLength(25);
    expect(lastIds()[0]).toBe('google:dup');
    expect(lastIds()).not.toContain('google:30');
  });

  it('does not slide older places into the window as recent ones load', () => {
    // The 10 newest have already loaded (have names); the window stays the newest 25.
    mockHistory = Array.from({ length: 40 }, (_, i) => row(i, `google:${i}`, i < 10 ? `Name ${i}` : ''));
    renderScreen();
    expect(lastIds()).toEqual(Array.from({ length: 15 }, (_, i) => `google:${i + 10}`));
  });

  it('opens a reloaded place with its own address, not the search location', () => {
    mockHistory = [row(0, 'google:abc', 'Pie Shop')];
    mockLoaded.set('google:abc', { id: 'google:abc', name: 'Pie Shop', url: '', location: { address1: '1 Real St' }, coordinates: { latitude: 40, longitude: -83 } });
    const { getByText } = renderScreen();
    fireEvent.press(getByText('Pie Shop'));
    const selected = dispatch.mock.calls.find(([a]) => a.type === ActionType.SetSelectedBusiness)[0].payload.business;
    expect(selected.location.address1).toBe('1 Real St');
    expect(selected.coordinates).toEqual({ latitude: 40, longitude: -83 });
    expect(selected.url).toBe('');
  });

  it('shows Google attribution when the history includes Google places', () => {
    mockHistory = [row(0, 'google:abc', 'Pie Shop')];
    expect(renderScreen().getByText('Google Maps')).toBeTruthy();
    mockHistory = [row(0, 'yelp-1', 'Yelp Spot')];
    expect(renderScreen().queryByText('Google Maps')).toBeNull();
  });
});
