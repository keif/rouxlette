import React from 'react';
import { Text, StyleSheet } from 'react-native';
import { supperClub } from '../../theme/supperClub';

// Only ids are read, so saved entries (favorites, history) can pass { id } too.
type Attributable = { id?: string | null };

const hasPrefix = (businesses: Attributable[], prefix: string) =>
  businesses.some(b => typeof b.id === 'string' && b.id.startsWith(prefix));

/**
 * Required data attribution for non-Yelp providers, keyed off the id prefix:
 * - `osm:`    → ODbL: "© OpenStreetMap contributors"
 * - `google:` → Places policy: "Google Maps" when results show without a Google map
 * For all-Yelp result sets this renders nothing, preserving the existing look.
 */
export const ProviderAttribution: React.FC<{ businesses: Attributable[] }> = ({ businesses }) => {
  const hasGoogle = hasPrefix(businesses, 'google:');
  const hasOsm = hasPrefix(businesses, 'osm:');
  if (!hasGoogle && !hasOsm) return null;
  return (
    <>
      {/* Google requires the "Google Maps" text unmodified and untranslated. */}
      {hasGoogle && <Text style={[styles.text, styles.google]} numberOfLines={1}>Google Maps</Text>}
      {hasOsm && <Text style={styles.text}>Data © OpenStreetMap contributors</Text>}
    </>
  );
};

const styles = StyleSheet.create({
  text: { fontSize: 11, color: supperClub.textMuted, textAlign: 'center', paddingVertical: 8 },
  // Google text attribution: 12–16sp, weight 400, white/#1F1F1F/#5E5E5E with
  // 4.5:1 contrast. The app background is dark, so white.
  google: { fontSize: 12, fontWeight: '400', color: '#FFFFFF' },
});

export default ProviderAttribution;
