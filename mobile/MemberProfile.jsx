import { COMPATIBILITY_QUESTIONS, compatibilityAnswers } from './shared/compatibility.mjs';
import React, { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Animated, Easing, Pressable, StyleSheet, Text, View } from 'react-native';
import ProfileBadges from './ProfileBadges';
import { ProtectedPhoto } from './PhotoProfiles';
import SafetyActions from './SafetyActions';
import RilvaLoading from './RilvaLoading';
import { PromptCards } from './ProfilePrompts';

export default function MemberProfile({ profile, viewerUid, photos, matchId, call, getToken, onBlocked, onPromptSignal, signalBusy }) {
  const [album, setAlbum] = useState(null);
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);
  const [index, setIndex] = useState(0);
  const [reduceMotion, setReduceMotion] = useState(true);
  const reveal = useRef(new Animated.Value(1)).current;
  const ownerUid = profile.uid;
  const loadAlbum = photos === undefined;
  const gallery = photos ?? album ?? [];
  const currentIndex = Math.min(index, Math.max(0, gallery.length - 1));
  const selectedPhoto = gallery[currentIndex];
  const loading = loadAlbum && !album && !error;
  const name = profile.name?.trim() || 'Your profile';
  const initial = Array.from(name)[0].toUpperCase();

  useEffect(() => {
    if (!loadAlbum) return;
    let active = true;
    setAlbum(null);
    setError('');
    const request = ownerUid === viewerUid ? call('getMyPhotos') : call('getProfilePhotos', { targetUid: ownerUid });
    request.then(({ data }) => {
      if (active) setAlbum(data.photos || []);
    }).catch(failure => {
      if (active) setError(failure.message || 'Could not load photos.');
    });
    return () => { active = false; };
  }, [call, loadAlbum, ownerUid, reload, viewerUid]);

  useEffect(() => {
    let active = true;
    const subscription = AccessibilityInfo.addEventListener('reduceMotionChanged', setReduceMotion);
    AccessibilityInfo.isReduceMotionEnabled().then(value => {
      if (active) setReduceMotion(value);
    }).catch(() => {});
    return () => { active = false; subscription.remove(); };
  }, []);

  useEffect(() => {
    if (reduceMotion) {
      reveal.setValue(1);
      return;
    }
    reveal.setValue(0);
    const entrance = Animated.timing(reveal, {
      toValue: 1, duration: 420, easing: Easing.out(Easing.cubic), useNativeDriver: true,
    });
    entrance.start();
    return () => entrance.stop();
  }, [ownerUid, reduceMotion, reveal]);

  return <View style={styles.card}>
    <View style={[styles.portrait, !selectedPhoto && !loading && styles.emptyPortrait]}>
      {selectedPhoto ? <Animated.View style={[StyleSheet.absoluteFill, {
        transform: [{ scale: reveal.interpolate({ inputRange: [0, 1], outputRange: [1.035, 1] }) }],
      }]}>
        <ProtectedPhoto key={selectedPhoto.id} viewerUid={viewerUid} ownerUid={ownerUid}
          photo={selectedPhoto} getToken={getToken} style={styles.image} loadingLabel="Loading photo…" />
      </Animated.View>
        : <View style={styles.fallback}>
          {loading ? <View style={styles.photoLoading}><RilvaLoading compact label="Loading profile photos…" /></View>
            : <Text accessible={false} allowFontScaling={false} style={styles.initial}>{initial}</Text>}
        </View>}
      {gallery.length > 1 && <Text accessibilityLiveRegion="polite" accessibilityLabel={`Photo ${currentIndex + 1} of ${gallery.length}`} style={styles.counter}>{currentIndex + 1} / {gallery.length}</Text>}
    </View>
    <View style={styles.content}>
      <View style={styles.identity}>
        <Text accessibilityRole="header" style={styles.name}>{name}{profile.age ? <Text style={styles.age}>{', ' + profile.age}</Text> : null}</Text>
        {profile.city ? <Text style={styles.location}>{profile.city}</Text> : null}
        <ProfileBadges badges={profile.badges} variant="profile" />
      </View>
      {gallery.length > 1 && <View style={styles.pages}>
        {gallery.map((photo, position) => <Pressable key={photo.id} accessibilityRole="button"
          accessibilityLabel={`Show photo ${position + 1}`} accessibilityState={{ selected: position === currentIndex }}
          style={[styles.page, position === currentIndex && styles.currentPage]} onPress={() => setIndex(position)}>
          <Text style={[styles.pageLabel, position === currentIndex && styles.currentPageLabel]}>{position + 1}</Text>
        </Pressable>)}
      </View>}
      {error ? <View>
        <Text accessibilityLiveRegion="polite" style={styles.location}>{error}</Text>
        <Pressable accessibilityRole="button" style={styles.retryButton} onPress={() => setReload(value => value + 1)}>
          <Text style={styles.retry}>Retry photos</Text>
        </Pressable>
      </View> : null}
      {profile.bio ? <View style={styles.section}>
        <Text accessibilityRole="header" style={styles.heading}>About</Text>
        <Text style={styles.bio}>{profile.bio}</Text>
      </View> : null}
      {!!Object.keys(compatibilityAnswers(profile.compatibility)).length && <View style={styles.section}>
        <Text accessibilityRole="header" style={styles.heading}>Everyday connection</Text>
        {COMPATIBILITY_QUESTIONS.filter(question => profile.compatibility?.[question.id]).map(question => <View key={question.id}>
          <Text style={styles.location}>{question.question}</Text>
          <Text style={styles.bio}>{profile.compatibility[question.id]}</Text>
        </View>)}
      </View>}
      <PromptCards prompts={profile.prompts} own={viewerUid === ownerUid} onSignal={onPromptSignal} disabled={signalBusy} />
      {(profile.intention || profile.pace) && <View style={styles.section}>
        <Text accessibilityRole="header" style={styles.heading}>Dating style</Text>
        <Text style={styles.detail}>{[profile.intention, profile.pace].filter(Boolean).join(' · ')}</Text>
      </View>}
      {!!profile.interests?.length && <View style={styles.section}>
        <Text accessibilityRole="header" style={styles.heading}>Interests</Text>
        <View style={styles.interests}>{profile.interests.map(interest => <View key={interest} style={styles.chip}>
          <Text style={styles.detail}>{interest}</Text>
        </View>)}</View>
      </View>}
      {selectedPhoto && viewerUid !== ownerUid && <SafetyActions key={selectedPhoto.id} targetUid={ownerUid}
        matchId={matchId} photoId={selectedPhoto.id} call={call} onBlocked={onBlocked} reportOnly />}
    </View>
  </View>;
}

const styles = StyleSheet.create({
  card: { borderRadius: 26, backgroundColor: '#fffaf5', borderColor: '#ead8cd', borderWidth: 1, overflow: 'hidden' },
  portrait: { aspectRatio: 0.94, width: '100%', maxHeight: 440, backgroundColor: '#9d625a', overflow: 'hidden' },
  emptyPortrait: { aspectRatio: 1.75 },
  image: { width: '100%', height: '100%' },
  fallback: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: '#673d3d' },
  photoLoading: { ...StyleSheet.absoluteFillObject, backgroundColor: '#f0e4da', justifyContent: 'center' },
  initial: { fontSize: 96, fontFamily: 'serif', color: '#f7dfd2', lineHeight: 117 },
  counter: { position: 'absolute', right: 14, top: 14, color: '#fff7ef', backgroundColor: '#302020', paddingHorizontal: 12, paddingVertical: 7, borderRadius: 20, fontSize: 13, fontWeight: '600' },
  content: { padding: 19, gap: 14 },
  identity: { gap: 6 },
  name: { color: '#33211e', fontFamily: 'serif', fontSize: 38, lineHeight: 47, fontWeight: '600' },
  age: { color: '#925449', fontWeight: '400' },
  location: { color: '#735951', fontSize: 14, lineHeight: 21 },
  pages: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  page: { minWidth: 44, minHeight: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', backgroundColor: '#f3e6df' },
  currentPage: { backgroundColor: '#673d3d' },
  pageLabel: { fontSize: 14, color: '#69463e', fontWeight: '600' },
  currentPageLabel: { color: '#fff8f1' },
  retryButton: { minHeight: 44, alignSelf: 'flex-start', justifyContent: 'center' },
  retry: { color: '#9a3d36', fontWeight: '700' },
  section: { borderTopColor: '#ebdcd2', borderTopWidth: 1, paddingTop: 13, gap: 8 },
  heading: { fontFamily: 'serif', color: '#33211e', fontSize: 21, fontWeight: '600' },
  bio: { color: '#49332d', fontSize: 16, lineHeight: 24 },
  detail: { color: '#62473f', fontSize: 14, lineHeight: 20 },
  interests: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  chip: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 16, backgroundColor: '#f5e7de' },
});
