import React, { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Alert, Animated, AppState, Easing, Pressable, StyleSheet, Text, View } from 'react-native';

const art = {
  member: require('./assets/badges/member.png'), plus: require('./assets/badges/plus.png'),
  pro: require('./assets/badges/pro.png'), document: require('./assets/badges/document.png'),
};
const layers = {
  plus: [require('./assets/badges/plus-body.png'), require('./assets/badges/plus-star.png')],
  pro: [require('./assets/badges/pro-body.png'), require('./assets/badges/pro-star.png'), require('./assets/badges/pro-orbit.png'), require('./assets/badges/pro-echo.png')],
};
const labels = { member: 'Rilva Member', plus: 'Rilva Plus', pro: 'Rilva Pro', document: 'Document verified', photo: 'Photo verified' };
const descriptions = {
  photo: 'A live selfie matched this member’s main profile photo.',
  member: 'Free membership. Rilva Plus is $15 per month or $99 per year. Rilva Pro is $29 per month. Paid subscriptions are coming soon.',
  plus: 'Plus membership · $15 per month or $99 per year.',
  pro: 'Pro membership · $29 per month.',
  document: 'This member has completed an identity document check. Members on every plan can earn this badge.',
};

function Badge({ kind, reduced, variant }) {
  const featured = variant === 'profile';
  const progress = useRef(new Animated.Value(0)).current;
  const [foreground, setForeground] = useState(AppState.currentState === 'active');
  useEffect(() => { const listener = AppState.addEventListener('change', state => setForeground(state === 'active')); return () => listener.remove(); }, []);
  useEffect(() => {
    progress.setValue(0);
    if (reduced || !foreground) return;
    const loop = Animated.loop(Animated.timing(progress, { toValue: 1, duration: kind === 'pro' ? 4400 : 3600, easing: Easing.inOut(Easing.sin), useNativeDriver: true, isInteraction: false }));
    loop.start(); return () => loop.stop();
  }, [kind, reduced, foreground, progress]);
  const scale = progress.interpolate({ inputRange: [0, 0.45, 1], outputRange: [1, kind === 'member' ? 1.14 : 1.08, 1] });
  const rotate = progress.interpolate({ inputRange: [0, 0.45, 1], outputRange: ['0deg', kind === 'pro' ? '12deg' : kind === 'plus' ? '-7deg' : '0deg', '0deg'] });
  return <Pressable accessibilityRole="button" accessibilityLabel={labels[kind]} style={[styles.badge, featured && styles.pill, featured && kind === 'photo' && styles.photoPill]}
    onPress={() => Alert.alert(labels[kind], descriptions[kind])}>
    {kind === 'photo' ? <Animated.View style={[styles.photoIcon, { transform: [{ scale }] }]}>
      <Text accessible={false} style={styles.check}>✓</Text>
    </Animated.View> : layers[kind] ? <View style={{ width: 32, height: 32 }}>
      {layers[kind].map((image, index) => <Animated.Image key={index} source={image} style={{ position: 'absolute', width: 32, height: 32,
        opacity: index === 1 || index === 3 ? progress.interpolate({ inputRange: [0, 0.5, 1], outputRange: [0.65, 1, 0.65] }) : 1,
        transform: index === 2 ? [{ rotate }] : [{ scale }] }} />)}
    </View> : <Animated.Image source={art[kind]} style={{ width: 27, height: 27, transform: [{ scale }, { rotate }] }} />}
    <Text style={styles.label}>{labels[kind]}</Text>
  </Pressable>;
}

export default function ProfileBadges({ badges, variant }) {
  const [reduced, setReduced] = useState(true);
  useEffect(() => {
    let active = true;
    const subscription = AccessibilityInfo.addEventListener('reduceMotionChanged', setReduced);
    AccessibilityInfo.isReduceMotionEnabled().then(value => { if (active) setReduced(value); }).catch(() => {});
    return () => { active = false; subscription.remove(); };
  }, []);
  const tier = ['plus', 'pro'].includes(badges?.tier) ? badges.tier : 'member';
  return <View style={[styles.row, variant === 'profile' && styles.pillRow]}>
    <Badge kind={tier} reduced={reduced} variant={variant} />
    {badges?.photoVerified === true && <Badge kind="photo" reduced={reduced} variant={variant} />}
    {badges?.documentVerified === true && <Badge kind="document" reduced={reduced} variant={variant} />}
  </View>;
}
const styles = StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 12 },
  badge: { flexDirection: 'row', minHeight: 44, alignItems: 'center', gap: 5, maxWidth: '100%' },
  pillRow: { gap: 7, marginTop: 5 },
  pill: { borderWidth: 1, borderColor: '#e9d8cb', borderRadius: 22, backgroundColor: '#f8ece1', paddingHorizontal: 10 },
  photoPill: { borderColor: '#cfdfd4', backgroundColor: '#e9f1eb' },
  photoIcon: { width: 22, height: 22, borderRadius: 11, backgroundColor: '#285447', alignItems: 'center', justifyContent: 'center' },
  check: { color: '#fff', fontSize: 13, fontWeight: '800' },
  label: { flexShrink: 1, color: '#59433e', fontWeight: '600', fontSize: 12 },
});
