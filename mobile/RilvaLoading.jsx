import React, { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Animated, Easing, Image, StyleSheet, Text, View } from 'react-native';

const mark = require('./assets/rilva-loading-mark.png');
const sheen = require('./assets/rilva-loading-sheen.png');

export default function RilvaLoading({ label, compact = false, style }) {
  const sweep = useRef(new Animated.Value(0)).current;
  const [reducedMotion, setReducedMotion] = useState(true);
  const size = compact ? 24 : 52;

  useEffect(() => {
    let active = true;
    let receivedChange = false;
    const subscription = AccessibilityInfo.addEventListener('reduceMotionChanged', reduced => {
      receivedChange = true;
      setReducedMotion(reduced);
    });
    AccessibilityInfo.isReduceMotionEnabled().then(reduced => {
      if (active && !receivedChange) setReducedMotion(reduced);
    }).catch(() => {});
    return () => {
      active = false;
      subscription.remove();
    };
  }, []);

  useEffect(() => {
    if (reducedMotion) return;
    sweep.setValue(0);
    const animation = Animated.loop(Animated.timing(sweep, {
      toValue: 1, duration: 1850, easing: Easing.linear, useNativeDriver: true, isInteraction: false,
    }));
    animation.start();
    return () => animation.stop();
  }, [reducedMotion, sweep]);

  const translateX = sweep.interpolate({
    inputRange: [0, 0.1, 0.76, 1],
    outputRange: [-size * 1.25, -size * 1.25, size * 1.25, size * 1.25],
  });

  return <View accessible accessibilityRole="progressbar" accessibilityState={{ busy: true }}
    accessibilityLabel={label} accessibilityLiveRegion="polite" style={[styles.container, compact && styles.compact, style]}>
    <View style={[styles.mark, { width: size, height: size, borderRadius: size * 13 / 48 }]} accessible={false}>
      <Image source={mark} style={{ width: size, height: size }} fadeDuration={0} />
      {!reducedMotion && <Animated.Image source={sheen} fadeDuration={0} resizeMode="stretch"
        style={[styles.sheen, { width: size, height: size * 2, top: -size / 2, transform: [{ translateX }, { rotate: '-20deg' }] }]} />}
    </View>
    <Text style={[styles.label, compact && styles.compactLabel]}>{label}</Text>
  </View>;
}

const styles = StyleSheet.create({
  container: { alignSelf: 'center', alignItems: 'center', gap: 8, paddingVertical: 12 },
  compact: { flexDirection: 'row', flexShrink: 1, gap: 6, paddingVertical: 0 },
  mark: { overflow: 'hidden', flexShrink: 0 },
  sheen: { position: 'absolute', left: 0 },
  label: { color: '#735951', fontSize: 14, fontWeight: '600', textAlign: 'center' },
  compactLabel: { fontSize: 13, flexShrink: 1 },
});
