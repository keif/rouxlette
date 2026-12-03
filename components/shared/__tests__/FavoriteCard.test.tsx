import React from 'react';
import { render, fireEvent } from '@testing-library/react-native';
import { RootContext } from '../../../context/RootContext';
import { initialAppState } from '../../../context/state';
import { ActionType } from '../../../context/actions';
import FavoriteCard from '../FavoriteCard';

const dispatch = jest.fn();
const renderCard = (props: any) =>
  render(
    <RootContext.Provider value={{ state: initialAppState, dispatch }}>
      <FavoriteCard {...props} />
    </RootContext.Provider>,
  );

const stub = (id: string) => ({ id, name: '', categories: [], addedAt: Date.now() });
const filled = (id: string) => ({ ...stub(id), name: 'Pie Shop', categories: ['pizza'] });

beforeEach(() => jest.clearAllMocks());

describe('FavoriteCard with ID-only saved entries', () => {
  it('shows a loading placeholder and does not open the sheet while loading', () => {
    const onRetry = jest.fn();
    const { getByText, getByTestId } = renderCard({ favorite: stub('google:1'), onRetry });
    expect(getByText('Saved place')).toBeTruthy();
    expect(getByTestId('favorite-load-state').props.children).toBe('Loading details…');
    fireEvent.press(getByTestId('favorite-card'));
    expect(onRetry).not.toHaveBeenCalled();
    expect(dispatch).not.toHaveBeenCalled();
  });

  it('offers tap to retry after a failed load', () => {
    const onRetry = jest.fn();
    const { getByTestId } = renderCard({ favorite: stub('yelp-1'), loadFailed: true, onRetry });
    expect(getByTestId('favorite-load-state').props.children).toMatch(/Tap to retry/);
    fireEvent.press(getByTestId('favorite-card'));
    expect(onRetry).toHaveBeenCalledWith('yelp-1');
    expect(dispatch).not.toHaveBeenCalled();
  });

  it('opens the sheet once details are loaded, without a Yelp link for Google places', () => {
    const { getByText, getByTestId, queryByTestId } = renderCard({ favorite: filled('google:1') });
    expect(getByText('Pie Shop')).toBeTruthy();
    expect(queryByTestId('favorite-load-state')).toBeNull();
    expect(queryByTestId('yelp-button')).toBeNull();
    fireEvent.press(getByTestId('favorite-card'));
    const selected = dispatch.mock.calls.find(([a]) => a.type === ActionType.SetSelectedBusiness)[0];
    expect(selected.payload.business.url).toBe('');
  });

  it('keeps the Yelp link for Yelp places', () => {
    const { getByTestId } = renderCard({ favorite: filled('yelp-1') });
    expect(getByTestId('yelp-button')).toBeTruthy();
  });

  it('renders OSM entries from stored content with no load state', () => {
    const { getByText, queryByTestId } = renderCard({ favorite: { ...filled('osm:node/1'), name: 'OSM Diner' } });
    expect(getByText('OSM Diner')).toBeTruthy();
    expect(queryByTestId('favorite-load-state')).toBeNull();
  });
});
