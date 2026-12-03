import React, { useEffect, useRef, useState } from 'react';
import { AppState, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { AudioModule, RecordingPresets, setAudioModeAsync, useAudioPlayer, useAudioPlayerStatus, useAudioRecorder, useAudioRecorderState } from 'expo-audio';
import * as Files from 'expo-file-system/legacy';
import { MAX_VOICE_BYTES, MAX_VOICE_SECONDS } from './shared/chat-content.mjs';
const options = { ...RecordingPresets.HIGH_QUALITY, numberOfChannels: 1, bitRate: 32000 };
const seconds = duration => `${Math.floor(duration || 0)}s`;
async function discard(uri) { if (uri) await Files.deleteAsync(uri, { idempotent: true }).catch(() => {}); }
function Action({ children, onPress, disabled }) { return <Pressable accessibilityRole="button" onPress={onPress} disabled={disabled} style={[s.button, disabled && s.disabled]}><Text style={s.action}>{children}</Text></Pressable>; }
export function VoicePlayback({ item, matchId, call, mine }) {
  const player = useAudioPlayer(null);
  const status = useAudioPlayerStatus(player);
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const file = useRef(null), alive = useRef(true), lock = useRef(false);
  useEffect(() => {
    alive.current = true;
    const sub = AppState.addEventListener('change', state => { if (state !== 'active') player.pause(); });
    return () => { alive.current = false; sub.remove(); void discard(file.current); };
  }, [player]);
  async function play() {
    if (lock.current) return;
    if (status.playing) { player.pause(); return; }
    lock.current = true; setBusy(true); setError('');
    try {
      // Authorization is checked on every playback, including a locally prepared note.
      const { data } = await call('getVoiceMessage', { matchId, messageId: item.id });
      if (!alive.current || AppState.currentState !== 'active') return;
      if (!file.current) {
        const uri = `${Files.cacheDirectory}rilva-voice-${Date.now()}-${Math.random().toString(36).slice(2)}.m4a`;
        await Files.writeAsStringAsync(uri, data.base64, { encoding: Files.EncodingType.Base64 });
        if (!alive.current) { await discard(uri); return; }
        file.current = uri; player.replace({ uri });
      }
      await setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true, shouldPlayInBackground: false });
      if (status.didJustFinish) await player.seekTo(0);
      player.play();
    } catch (failure) { if (alive.current) setError(failure.message || 'Could not play this voice note.'); }
    finally { lock.current = false; if (alive.current) setBusy(false); }
  }
  return <View><Pressable accessibilityRole="button" accessibilityLabel={status.playing ? 'Pause voice note' : 'Play voice note'} disabled={busy} onPress={play} style={s.play}>
    <Text style={[s.playText, mine && s.mine]}>{busy ? 'Loading…' : status.playing ? 'Ⅱ' : '▶'}  Voice note · {seconds(item.voice?.duration)}</Text>
  </Pressable>{error ? <Text style={s.error}>{error}</Text> : null}</View>;
}
export function VoiceComposer({ matchId, call, onSent }) {
  const recorder = useAudioRecorder(options), state = useAudioRecorderState(recorder);
  const [draft, setDraft] = useState(null), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const alive = useRef(true), pending = useRef(null), lock = useRef(false), stopping = useRef(false), timer = useRef(null);
  async function finish() {
    if (stopping.current) return;
    stopping.current = true;
    try {
      if (recorder.isRecording) await recorder.stop();
      await setAudioModeAsync({ allowsRecording: false });
      if (alive.current && recorder.uri) setDraft({ uri: recorder.uri, duration: Math.min(MAX_VOICE_SECONDS, recorder.getStatus().durationMillis / 1000) });
    } catch (failure) { if (alive.current) setError('Could not finish recording. Try again.'); }
    finally { stopping.current = false; clearTimeout(timer.current); }
  }
  useEffect(() => {
    alive.current = true;
    const sub = AppState.addEventListener('change', next => { if (next !== 'active' && recorder.isRecording) void finish(); });
    return () => { alive.current = false; sub.remove(); clearTimeout(timer.current); if (recorder.isRecording) void recorder.stop().catch(() => {}); void discard(recorder.uri); };
  }, [recorder]);
  async function start() {
    if (lock.current) return;
    lock.current = true; setBusy(true); setError('');
    try {
      const permission = await AudioModule.requestRecordingPermissionsAsync();
      if (!permission.granted) throw new Error('Microphone access is needed to record a voice note. You can still send text.');
      if (!alive.current) return;
      await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true, shouldPlayInBackground: false });
      await recorder.prepareToRecordAsync();
      if (!alive.current) return;
      recorder.record({ forDuration: MAX_VOICE_SECONDS });
      timer.current = setTimeout(() => void finish(), MAX_VOICE_SECONDS * 1000 + 100);
    } catch (failure) { if (alive.current) setError(failure.message || 'Recording is unavailable.'); }
    finally { lock.current = false; if (alive.current) setBusy(false); }
  }
  async function send() {
    if (lock.current || !draft) return;
    lock.current = true; setBusy(true); setError('');
    try {
      if (!pending.current) {
        const info = await Files.getInfoAsync(draft.uri);
        if (!info.exists || info.size > MAX_VOICE_BYTES) throw new Error('This recording is too large. Try a shorter voice note.');
        pending.current = { matchId, clientId: `voice_${Date.now()}_${Math.random().toString(36).slice(2)}`, base64: await Files.readAsStringAsync(draft.uri, { encoding: Files.EncodingType.Base64 }) };
      }
      await call('sendVoiceMessage', pending.current);
      await discard(draft.uri);
      if (alive.current) { setDraft(null); pending.current = null; onSent(); }
    } catch (failure) { if (alive.current) setError(failure.message || 'Could not send. Tap Send voice note to retry.'); }
    finally { lock.current = false; if (alive.current) setBusy(false); }
  }
  if (Platform.OS === 'web') return null;
  return <View style={s.composer}>
    {state.isRecording ? <><Text accessibilityLiveRegion="polite" style={s.label}>Recording · {seconds(state.durationMillis / 1000)} / 30s</Text><Action onPress={finish}>Stop recording</Action></>
      : draft ? <><Text style={s.label}>Voice note ready</Text><Action onPress={send} disabled={busy}>{busy ? 'Sending…' : 'Send voice note'}</Action><Action disabled={busy} onPress={() => { void discard(draft.uri); setDraft(null); pending.current = null; setError(''); }}>Discard</Action></>
        : <Action onPress={start} disabled={busy}>{busy ? 'Opening microphone…' : 'Record a voice note'}</Action>}
    {error ? <Text accessibilityLiveRegion="polite" style={s.error}>{error}</Text> : null}
  </View>;
}
const s = StyleSheet.create({
  composer: { paddingHorizontal: 16, paddingVertical: 3, gap: 5, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center' },
  button: { minHeight: 44, paddingHorizontal: 10, justifyContent: 'center' }, action: { color: '#91433b', fontWeight: '600', fontSize: 12 },
  disabled: { opacity: 0.5 }, label: { color: '#64423d', fontSize: 13 }, play: { minHeight: 44, justifyContent: 'center' },
  playText: { color: '#472c42', fontSize: 15 }, mine: { color: '#fff7f0' }, error: { color: '#a23232', fontSize: 12, lineHeight: 18 },
});
