import React from 'react';
import { render } from '@testing-library/react-native';
import { ProviderAttribution } from '../ProviderAttribution';

describe('ProviderAttribution', () => {
  it('shows OSM attribution when an osm business is present', () => {
    const { getByText } = render(
      <ProviderAttribution businesses={[{ id: 'osm:node/1' } as any, { id: 'y1' } as any]} />
    );
    expect(getByText(/OpenStreetMap/)).toBeTruthy();
  });
  it('renders nothing when no osm businesses are present', () => {
    const { queryByText } = render(
      <ProviderAttribution businesses={[{ id: 'y1' } as any]} />
    );
    expect(queryByText(/OpenStreetMap/)).toBeNull();
  });
  it('renders nothing for an empty list', () => {
    const { queryByText } = render(<ProviderAttribution businesses={[]} />);
    expect(queryByText(/OpenStreetMap/)).toBeNull();
    expect(queryByText('Google Maps')).toBeNull();
  });
  it('shows Google Maps attribution when a google business is present', () => {
    const { getByText, queryByText } = render(
      <ProviderAttribution businesses={[{ id: 'google:abc' } as any, { id: 'y1' } as any]} />
    );
    expect(getByText('Google Maps')).toBeTruthy();
    expect(queryByText(/OpenStreetMap/)).toBeNull();
  });
  it('styles Google Maps text per Google policy (>=12sp, weight 400, white on dark, one line)', () => {
    const { getByText } = render(<ProviderAttribution businesses={[{ id: 'google:abc' } as any]} />);
    const text = getByText('Google Maps');
    const style = Object.assign({}, ...[text.props.style].flat(Infinity));
    expect(style.fontSize).toBeGreaterThanOrEqual(12);
    expect(style.fontSize).toBeLessThanOrEqual(16);
    expect(style.fontWeight).toBe('400');
    expect(style.color).toBe('#FFFFFF');
    expect(text.props.numberOfLines).toBe(1);
  });
  it('shows both attributions for a mixed google + osm list', () => {
    const { getByText } = render(
      <ProviderAttribution businesses={[{ id: 'google:abc' } as any, { id: 'osm:node/1' } as any]} />
    );
    expect(getByText('Google Maps')).toBeTruthy();
    expect(getByText(/OpenStreetMap/)).toBeTruthy();
  });
  it('does not treat a google-like substring mid-id as a google business', () => {
    const { queryByText } = render(
      <ProviderAttribution businesses={[{ id: 'notgoogle:abc' } as any, { id: null } as any]} />
    );
    expect(queryByText('Google Maps')).toBeNull();
  });
});
