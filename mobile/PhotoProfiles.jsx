import { backendOrigin } from './firebase-config';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Image, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import SafetyActions from './SafetyActions';
import RilvaLoading from './RilvaLoading';
import { useScreenLayout } from './ScreenLayout';

const ENDPOINT = `${backendOrigin}/.netlify/functions/rilva-photos`;
const nonce = () => `${Date.now().toString(36)}_${Math.random().toString(36).slice(2)}`;

export function ProtectedPhoto({ viewerUid, ownerUid, photo, getToken, style, size = 'full', onSettled, loadingLabel, preloading = false }) {
  const photoId = photo?.id;
  const [session, setSession] = useState(null);
  const [failed, setFailed] = useState(false);
  const [revision, setRevision] = useState(0);
  const [loadedUri, setLoadedUri] = useState(null);
  const salt = useMemo(nonce, [viewerUid, ownerUid, photoId]);
  useEffect(() => {
    if (!photoId) return;
    let alive = true;
    setFailed(false);
    getToken(viewerUid, revision > 0).then(token => {
      if (alive) setSession({ token, salt, revision });
    }).catch(() => {
      if (alive) { setFailed(true); onSettled?.(photoId); }
    });
    return () => { alive = false; };
  }, [viewerUid, photoId, salt, revision, getToken, onSettled]);
  const source = useMemo(() => {
    if (!photoId || !session?.token || session.salt !== salt || session.revision !== revision) return null;
    // A view-specific URL avoids sharing an authorized response across accounts or screens.
    const uri = `${ENDPOINT}?ownerUid=${encodeURIComponent(ownerUid)}&photoId=${encodeURIComponent(photoId)}&size=${size}&view=${salt}_${revision}`;
    return { uri, headers: { Authorization: `Bearer ${session.token}` }, cache: 'reload' };
  }, [photoId, ownerUid, size, salt, revision, session]);
  if (!photo || failed) return <View style={[s.placeholder, style]}><Text style={s.muted}>{failed ? 'Photo unavailable' : 'No photo added yet'}</Text></View>;
  const image = source && <Image accessibilityLabel="Member profile photo, not an identity verification"
    style={loadingLabel ? StyleSheet.absoluteFill : [s.photo, style]}
    source={source} resizeMode="cover" fadeDuration={size === 'full' ? undefined : 0} resizeMethod={size === 'avatar' ? 'resize' : 'auto'}
    onLoad={() => {
      if (loadingLabel) setLoadedUri(source.uri);
      onSettled?.(photoId);
    }}
    onError={() => {
      if (revision === 0) setRevision(1);
      else { setFailed(true); onSettled?.(photoId); }
    }} />;
  if (!loadingLabel) return image || <View style={[s.placeholder, style]}><ActivityIndicator color="#a63b35" /></View>;
  return <View style={[s.photo, style]}>
    {image}
    {!preloading && (!source || loadedUri !== source.uri) && <View style={[StyleSheet.absoluteFill, s.placeholder]} pointerEvents="none">
      <RilvaLoading compact label={loadingLabel} />
    </View>}
  </View>;
}

export function PhotoGallery({ viewerUid, ownerUid, photos = [], getToken, call, onBlocked, matchId }) {
  const [index, setIndex] = useState(0);
  const selected = photos[Math.min(index, Math.max(0, photos.length - 1))];
  if (!photos.length) return null;
  return <View style={s.gallery}>
    <ProtectedPhoto key={`${ownerUid}_${selected.id}`} viewerUid={viewerUid} ownerUid={ownerUid} photo={selected} getToken={getToken} style={s.cover} />
    <View style={s.row}>
      <Text style={s.muted}>Photo {Math.min(index + 1, photos.length)} / {photos.length}</Text>
      {photos.length > 1 ? <TouchableOpacity accessibilityRole="button" onPress={() => setIndex(value => (value + 1) % photos.length)}><Text style={s.link}>Next photo →</Text></TouchableOpacity> : null}
    </View>
    {viewerUid !== ownerUid && call ? <SafetyActions key={selected.id} targetUid={ownerUid} matchId={matchId} photoId={selected.id} call={call} onBlocked={onBlocked} reportOnly /> : null}
  </View>;
}

export default function PhotoManager({ uid, call, getToken, published, onMainChanged, onPhotosChange, onBusyChange }) {
  const { compact } = useScreenLayout();
  const [photos, setPhotos] = useState([]), [version, setVersion] = useState(0);
  const [loading, setLoading] = useState(true), [busy, setBusy] = useState(''), [error, setError] = useState('');
  const alive = useRef(true), lock = useRef(false), pending = useRef(null), request = useRef(null);
  useEffect(() => { alive.current = true; void load(); return () => { alive.current = false; request.current?.abort(); pending.current = null; }; }, [uid]);
  useEffect(() => { onBusyChange?.(!!busy); }, [busy, onBusyChange]);
  useEffect(() => () => onBusyChange?.(false), [onBusyChange]);
  async function load(clearError = true) {
    if (clearError) setError('');
    try {
      const result = (await call('getMyPhotos')).data;
      if (alive.current) { setPhotos(result.photos); setVersion(result.version); onPhotosChange?.(result.photos); }
    } catch (failure) { if (alive.current) setError(failure.message || 'Could not load your photos.'); }
    finally { if (alive.current) setLoading(false); }
  }
  async function sendPrepared() {
    if (!pending.current || !alive.current) return;
    setBusy('Uploading photo…');
    const token = await getToken(uid);
    request.current = new AbortController();
    const timeout = setTimeout(() => request.current?.abort(), 30000);
    try {
      const response = await fetch(ENDPOINT, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify({ data: pending.current }), signal: request.current.signal });
      const result = await response.json().catch(() => null);
      if (!response.ok || !result?.data?.photo) throw new Error(result?.error?.message || 'Could not upload your photo.');
      pending.current = null;
      await load();
    } finally { clearTimeout(timeout); }
  }
  async function choose(retry = false) {
    if (lock.current) return;
    lock.current = true; setError(''); setBusy(retry ? 'Retrying upload…' : 'Choosing photo…');
    try {
      if (!retry) {
        let picker, manipulator;
        try { [picker, manipulator] = await Promise.all([import('expo-image-picker'), import('expo-image-manipulator')]); }
        catch { throw new Error('This installed Rilva build needs the photo update. Install the new build to choose photos.'); }
        const selection = await picker.launchImageLibraryAsync({ mediaTypes: ['images'], allowsEditing: false, quality: 1, exif: false, base64: false });
        if (selection.canceled || !alive.current) return;
        const image = selection.assets[0]; setBusy('Preparing photo…');
        if (!Number.isFinite(image.width) || !Number.isFinite(image.height) || image.width < 100 || image.height < 100 || image.width * image.height > 50000000) throw new Error('Choose a photo at least 100 pixels on each side and under 50 megapixels.');
        const actions = image.width >= image.height ? [{ resize: { width: Math.min(1280, image.width) } }] : [{ resize: { height: Math.min(1280, image.height) } }];
        const prepared = await manipulator.manipulateAsync(image.uri, actions, { compress: 0.8, format: manipulator.SaveFormat.JPEG, base64: true });
        if (!alive.current) return;
        if (!prepared.base64 || prepared.base64.length > 2796204) throw new Error('Choose a smaller photo; the prepared image must be under 2 MB.');
        pending.current = { clientId: `photo_${nonce()}_${nonce()}`, base64: prepared.base64 };
      }
      await sendPrepared();
    } catch (failure) {
      if (alive.current) setError(failure.name === 'AbortError' ? 'Upload took too long. Refresh or retry; the same upload will not be added twice.' : failure.message || 'Photo upload failed.');
    } finally { lock.current = false; if (alive.current) setBusy(''); }
  }
  async function edit(action, data) {
    if (lock.current) return;
    lock.current = true; setBusy('Updating photos…'); setError('');
    try {
      const result = (await call(action, { ...data, version })).data;
      if (alive.current && photos[0]?.id !== result.photos[0]?.id) onMainChanged?.();
      if (alive.current) { setPhotos(result.photos); setVersion(result.version); onPhotosChange?.(result.photos); }
    } catch (failure) { await load(false); if (alive.current) setError(failure.message || 'Could not update photos.'); }
    finally { lock.current = false; if (alive.current) setBusy(''); }
  }
  function move(index, direction) {
    const order = photos.map(photo => photo.id); [order[index], order[index + direction]] = [order[index + direction], order[index]];
    void edit('reorderPhotos', { photoIds: order });
  }
  return <View style={s.manager}>
    <Text style={s.heading}>Your photos</Text>
    <Text style={s.copy}>{published ? 'New photos will be visible to eligible members and your matches.' : 'Photos stay private until you publish your dating profile.'} Upload only photos you have permission to share. A photo is not an identity-verification badge.</Text>
    {loading ? <ActivityIndicator color="#a63b35" /> : null}
    <View style={s.grid}>{photos.map((photo, index) => <View key={photo.id} style={[s.tile, compact && s.tileWide]}>
      <ProtectedPhoto viewerUid={uid} ownerUid={uid} photo={photo} getToken={getToken} size="card" style={s.thumb} />
      <Text style={s.muted}>{index === 0 ? 'Cover photo' : `Photo ${index + 1}`}</Text>
      <View style={s.row}>
        {index > 0 ? <TouchableOpacity accessibilityLabel={`Move photo ${index + 1} earlier`} disabled={!!busy} onPress={() => move(index, -1)}><Text style={s.link}>←</Text></TouchableOpacity> : null}
        {index < photos.length - 1 ? <TouchableOpacity accessibilityLabel={`Move photo ${index + 1} later`} disabled={!!busy} onPress={() => move(index, 1)}><Text style={s.link}>→</Text></TouchableOpacity> : null}
        <TouchableOpacity disabled={!!busy} onPress={() => Alert.alert('Remove this photo?', 'It will disappear from your profile immediately. Storage deletion runs in the background. Reported photos may be kept privately for review for up to 30 days.', [{ text: 'Keep photo', style: 'cancel' }, { text: 'Remove', style: 'destructive', onPress: () => edit('deletePhoto', { photoId: photo.id }) }])}><Text style={s.link}>Remove</Text></TouchableOpacity>
      </View>
    </View>)}</View>
    {busy ? <View style={s.row}><ActivityIndicator color="#a63b35" /><Text style={s.copy}>{busy}</Text></View> : null}
    {error ? <Text accessibilityLiveRegion="polite" style={s.error}>{error}</Text> : null}
    <View style={s.row}>
      <TouchableOpacity accessibilityRole="button" disabled={!!busy || loading || photos.length >= 6 || !!pending.current} onPress={() => choose()}><Text style={s.link}>{photos.length >= 6 ? 'Six photos added' : '+ Add a photo'}</Text></TouchableOpacity>
      {pending.current ? <TouchableOpacity disabled={!!busy} onPress={() => choose(true)}><Text style={s.link}>Retry upload</Text></TouchableOpacity> : null}
      <TouchableOpacity disabled={!!busy} onPress={() => load()}><Text style={s.link}>Refresh</Text></TouchableOpacity>
    </View>
    {pending.current && !busy ? <TouchableOpacity onPress={() => { pending.current = null; setError('Retry cleared. Refresh to check whether the upload completed before choosing another photo.'); }}><Text style={s.link}>Clear pending retry</Text></TouchableOpacity> : null}
    <Text style={s.muted}>{photos.length}/6 photos · Reported photos may be retained privately for up to 30 days.</Text>
  </View>;
}
const s = StyleSheet.create({
  manager: { paddingVertical: 18, gap: 12 }, heading: { fontSize: 23, color: '#34251f', fontFamily: 'serif' }, copy: { fontSize: 13, lineHeight: 21, color: '#796b63' }, muted: { fontSize: 11, lineHeight: 18, color: '#796b63' },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }, grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 }, tile: { width: '47%', gap: 6 },
  tileWide: { width: '100%' },
  photo: { backgroundColor: '#f0e4da', overflow: 'hidden' }, thumb: { height: 160, width: '100%', borderRadius: 14 }, cover: { height: 280, width: '100%', borderRadius: 18 }, placeholder: { backgroundColor: '#f0e4da', alignItems: 'center', justifyContent: 'center' },
  link: { color: '#a63b35', fontSize: 12, fontWeight: '700', paddingVertical: 10 }, error: { color: '#a63b35', fontSize: 13 }, gallery: { gap: 8, marginBottom: 10 },
});
