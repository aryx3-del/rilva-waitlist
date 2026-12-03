import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, AppState, Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import PhotoManager, { ProtectedPhoto } from './PhotoProfiles';
import RilvaLoading from './RilvaLoading';

const states = {
  unstarted: { title: 'Ready for a selfie', detail: 'Use good light and keep your face visible.' },
  pending: { title: 'Check in progress', detail: 'Finish your selfie in Didit. Rilva can check the result when you return.' },
  retry: { title: 'Try another selfie', detail: 'We couldn’t confirm a match this time. Try again with good lighting and a clear view of your face.' },
  approved: { title: 'Photo verified', detail: 'Your live selfie matched your main profile photo. Rilva shows the Photo verified badge on your profile.' },
};
const diditLink = url => typeof url === 'string' && /^https:\/\/verify\.didit\.me(?:[/?#]|$)/.test(url);

function Action({ label, onPress, primary, disabled }) {
  return <Pressable accessibilityRole="button" accessibilityState={{ disabled: !!disabled }} disabled={disabled}
    onPress={onPress} style={[styles.action, primary && styles.primary, disabled && styles.disabled]}>
    <Text style={[styles.actionText, primary && styles.primaryText]}>{label}</Text>
  </Pressable>;
}

export default function PhotoVerification({ uid, call, getToken, published, onResult }) {
  const [photo, setPhoto] = useState(undefined);
  const [status, setStatus] = useState(null);
  const [handoff, setHandoff] = useState(null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [editing, setEditing] = useState(false);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [returned, setReturned] = useState(false);
  const currentPhoto = useRef(undefined);
  const active = useRef(false);
  const lock = useRef(false);
  const awaitingReturn = useRef(false);
  const wentAway = useRef(false);

  const run = useCallback(async (label, job) => {
    if (!active.current || lock.current) return;
    lock.current = true;
    setBusy(label); setError('');
    try { await job(); }
    catch (failure) {
      if (active.current) {
        if ([409, 412].includes(failure.status)) {
          currentPhoto.current = undefined;
          setPhoto(undefined); setStatus(null); setHandoff(null);
          onResult(false);
        }
        setError(failure.message || 'Couldn’t complete the photo check. Try again.');
      }
    } finally {
      lock.current = false;
      if (active.current) setBusy('');
    }
  }, [onResult]);

  const applyStatus = useCallback(result => {
    if (!Object.hasOwn(states, result.status)) throw new Error('Couldn’t read the verification status. Try again.');
    setStatus(result.status);
    onResult(result.status === 'approved');
    if (result.status !== 'pending') setHandoff(null);
  }, [onResult]);

  const refresh = useCallback(() => run('Checking photo status…', async () => {
    const { data: album } = await call('getMyPhotos');
    if (!active.current) return;
    const main = album.photos[0] || null;
    if (currentPhoto.current?.id !== main?.id) {
      if (currentPhoto.current !== undefined) onResult(false);
      setStatus(null); setHandoff(null);
    }
    currentPhoto.current = main;
    setPhoto(main);
    if (!main) { onResult(false); return; }
    const { data } = await call('checkPhotoVerification', { photoId: main.id });
    if (active.current) applyStatus(data);
  }), [applyStatus, call, onResult, run]);

  useEffect(() => {
    active.current = true;
    void refresh();
    const changes = AppState.addEventListener('change', state => {
      if (!awaitingReturn.current) return;
      if (state !== 'active') wentAway.current = true;
      else if (wentAway.current) {
        awaitingReturn.current = false; wentAway.current = false;
        setReturned(true);
      }
    });
    return () => { active.current = false; changes.remove(); };
  }, [refresh]);

  useEffect(() => {
    if (!returned || busy || editing) return;
    setReturned(false);
    void refresh();
  }, [returned, busy, editing, refresh]);

  async function openSelfie(url) {
    if (!diditLink(url)) {
      throw new Error('Couldn’t open the Didit selfie link.');
    }
    awaitingReturn.current = true; wentAway.current = false;
    try { await Linking.openURL(url); }
    catch {
      awaitingReturn.current = false;
      throw new Error('Couldn’t open your browser. You can reopen the selfie link or check your result.');
    }
  }

  function confirmStart() {
    const photoId = photo.id;
    Alert.alert('Share your main photo with Didit?', 'If you agree, Rilva sends your main profile photo to Didit. Didit uses your camera for a live selfie and compares the faces. The check is optional and requires no ID.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Agree and continue', onPress: () => run('Opening selfie check…', async () => {
        if (currentPhoto.current?.id !== photoId) return;
        const { data } = await call('startPhotoVerification', { consent: true, photoId });
        if (!active.current) return;
        applyStatus(data);
        if (data.status === 'pending') {
          setHandoff(diditLink(data.url) ? { photoId, url: data.url } : null);
          if (data.url) await openSelfie(data.url);
        }
      }) },
    ]);
  }

  const info = status ? states[status] : null;
  const selfieUrl = handoff?.photoId === photo?.id ? handoff?.url : null;
  return <View style={styles.screen}>
    <View style={styles.card}>
      <Text style={styles.label}>Your main photo</Text>
      {photo ? <ProtectedPhoto key={photo.id} viewerUid={uid} ownerUid={uid} photo={photo} getToken={getToken}
        size="card" style={styles.photo} loadingLabel="Loading your photo…" /> : null}
      {photo === null && <Text style={styles.copy}>Add a clear photo of yourself to start your selfie check. The first photo in your profile is your main photo.</Text>}
      {!editing && photo !== undefined && <Action label={photo ? 'Manage photos' : 'Add a main photo'}
        primary={!photo} disabled={!!busy} onPress={() => setEditing(true)} />}
      {editing && <>
        <PhotoManager uid={uid} call={call} getToken={getToken} published={published}
          onMainChanged={() => { currentPhoto.current = undefined; setPhoto(undefined); setStatus(null); setHandoff(null); onResult(false); }}
          onBusyChange={setPhotoBusy} />
        <Action label="Done editing photos" primary disabled={photoBusy} onPress={() => { setEditing(false); void refresh(); }} />
      </>}
    </View>
    {!editing && photo && <View style={[styles.card, status === 'approved' && styles.verified]}>
      <Text accessibilityRole="header" accessibilityLiveRegion="polite" style={styles.heading}>{info?.title || 'Photo verification'}</Text>
      {info ? <Text style={styles.copy}>{info.detail}</Text> : null}
      {status === 'pending' ? <>
        <Action label="Check result" primary disabled={!!busy} onPress={refresh} />
        {selfieUrl
          ? <Action label="Reopen selfie check" disabled={!!busy} onPress={() => run('Opening selfie check…', () => openSelfie(selfieUrl))} />
          : <Action label="Start a new selfie check" disabled={!!busy} onPress={confirmStart} />}
      </> : null}
      {status === 'unstarted' || status === 'retry'
        ? <Action label={status === 'retry' ? 'Try selfie again' : 'Start selfie check'} primary disabled={!!busy} onPress={confirmStart} />
        : null}
    </View>}
    {busy ? <RilvaLoading compact label={busy} /> : null}
    {error ? <View style={styles.card}>
      <Text accessibilityLiveRegion="polite" style={styles.error}>{error}</Text>
      <Action label="Refresh photo and status" disabled={!!busy || editing} onPress={refresh} />
    </View> : null}
    <View style={styles.card}>
      <Text accessibilityRole="header" style={styles.heading}>What the badge means</Text>
      <Text style={styles.copy}>The badge confirms a live selfie matched the current main photo. Changing that photo requires a new check. Identity, age, and personal safety are outside the scope of this check.</Text>
    </View>
  </View>;
}

const styles = StyleSheet.create({
  screen: { gap: 12 },
  card: { gap: 10, padding: 15, borderWidth: 1, borderColor: '#ead8cc', borderRadius: 19, backgroundColor: '#fffaf5' },
  verified: { backgroundColor: '#eef2e9', borderColor: '#cfdfd4' },
  photo: { width: '100%', aspectRatio: 1.3, maxHeight: 235, borderRadius: 14 },
  label: { color: '#673d3d', fontSize: 12, fontWeight: '700' },
  heading: { color: '#34251f', fontFamily: 'serif', fontSize: 23 },
  copy: { color: '#69564e', fontSize: 14, lineHeight: 21 },
  action: { minHeight: 44, padding: 10, borderWidth: 1, borderColor: '#ead8cc', borderRadius: 20, justifyContent: 'center', alignItems: 'center' },
  primary: { backgroundColor: '#a63b35', borderColor: '#a63b35' },
  actionText: { color: '#673d3d', textAlign: 'center', fontSize: 14, fontWeight: '700' },
  primaryText: { color: '#fffaf6' },
  disabled: { opacity: 0.55 },
  error: { color: '#942f32', fontSize: 14, lineHeight: 21 },
});
