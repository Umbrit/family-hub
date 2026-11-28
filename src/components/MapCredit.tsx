import { useEffect, useState } from 'react';
import { Animated, StyleSheet } from 'react-native';

/**
 * The map data licences (OpenStreetMap, OpenFreeMap, Esri) ask for a visible
 * credit. Instead of a permanent (i) button we show a small line of text when
 * the map opens and fade it out after a few seconds; full credits are in
 * Settings → Map credits.
 */
export function MapCredit({
  position,
  imagery,
  light,
}: {
  position?: { top?: number; bottom?: number; left?: number; right?: number };
  /** satellite photos are (or may become) visible */
  imagery: boolean;
  /** white text (night map / satellite) */
  light: boolean;
}) {
  const [opacity] = useState(() => new Animated.Value(1));
  useEffect(() => {
    const t = setTimeout(() => Animated.timing(opacity, { toValue: 0, duration: 700, useNativeDriver: true }).start(), 5000);
    return () => clearTimeout(t);
  }, [opacity]);
  return (
    <Animated.Text
      pointerEvents="none"
      numberOfLines={1}
      style={[styles.text, position ?? { bottom: 6, left: 8 }, { opacity, color: light ? 'rgba(255,255,255,0.85)' : 'rgba(60,64,67,0.75)' }, light ? styles.darkShadow : styles.lightShadow]}
    >
      © OpenStreetMap{imagery ? ' · Esri' : ''}
    </Animated.Text>
  );
}

const styles = StyleSheet.create({
  text: { position: 'absolute', fontSize: 10, fontWeight: '500' },
  lightShadow: { textShadowColor: 'rgba(255,255,255,0.9)', textShadowRadius: 3, textShadowOffset: { width: 0, height: 0 } },
  darkShadow: { textShadowColor: 'rgba(0,0,0,0.7)', textShadowRadius: 3, textShadowOffset: { width: 0, height: 0 } },
});
