import React, { useRef, useState } from 'react';
import { ActivityIndicator, Alert, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { REPORT_REASONS } from './shared/safety-options.mjs';
import { ScreenSheet } from './ScreenLayout';

export default function SafetyActions({ targetUid, matchId, photoId, call, onBlocked, reportOnly = false }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [details, setDetails] = useState('');
  const [block, setBlock] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const lock = useRef(false);
  const submission = useRef(null);
  async function submit(reporting) {
    if (lock.current) return;
    const data = { targetUid, ...(matchId ? { matchId } : {}), ...(reporting && photoId ? { photoId } : {}) };
    if (reporting) {
      if (!reason) { setError('Choose a reason for your report.'); return; }
      const content = JSON.stringify({ reason, details: details.trim(), block });
      if (submission.current?.content !== content) submission.current = { content, id: `${Date.now().toString(36)}_${Math.random().toString(36).slice(2)}_${Math.random().toString(36).slice(2)}` };
      Object.assign(data, { reason, details: details.trim(), block, clientId: submission.current.id });
    }
    lock.current = true; setBusy(true); setError('');
    try {
      const result = (await call(reporting ? 'reportProfile' : 'blockProfile', data)).data;
      setOpen(false);
      Alert.alert(reporting ? 'Report saved' : 'Person blocked', reporting
        ? `Your report was saved for review. ${result.blocked ? 'This person is also blocked. ' : ''}Find your receipt under Safety & support → Your reports.`
        : 'They are hidden from your discovery and inbox. Neither of you can send further messages.');
      if (result.blocked) onBlocked?.();
    } catch (failure) {
      if (reporting) setError(failure.message || 'Could not save your report. Please try again.');
      else Alert.alert('Could not block', failure.message || 'Please try again.');
    } finally { lock.current = false; setBusy(false); }
  }
  return <>
    <View style={s.actions}>
      <TouchableOpacity accessibilityRole="button" disabled={busy} onPress={() => { setError(''); setOpen(true); }}><Text style={s.link}>{photoId ? 'Report this photo' : 'Report'}</Text></TouchableOpacity>
      {!reportOnly ? <TouchableOpacity accessibilityRole="button" disabled={busy} onPress={() => Alert.alert('Block this person?', 'They will disappear from your discovery and inbox. Neither of you can send further messages.', [{ text: 'Cancel', style: 'cancel' }, { text: 'Block', style: 'destructive', onPress: () => submit(false) }])}><Text style={s.link}>Block</Text></TouchableOpacity> : null}
    </View>
    <ScreenSheet visible={open} onRequestClose={() => { if (!busy) setOpen(false); }} contentStyle={s.sheet}>
        <TouchableOpacity accessibilityRole="button" disabled={busy} onPress={() => setOpen(false)}><Text style={s.link}>Cancel</Text></TouchableOpacity>
        <Text style={s.title}>Tell us what happened.</Text>
        <Text style={s.copy}>Your report is private from this person. Include only what is needed. For a matched conversation, the latest 20 messages are attached to help review the report.</Text>
        {photoId ? <Text style={s.copy}>The reported photo can be retained privately for review for up to 30 days, even if it is removed from the profile.</Text> : null}
        {REPORT_REASONS.map(option => <TouchableOpacity key={option.value} accessibilityRole="radio" accessibilityState={{ checked: reason === option.value }} disabled={busy} onPress={() => setReason(option.value)} style={[s.option, reason === option.value && s.chosen]}><Text style={s.copy}>{reason === option.value ? '● ' : '○ '}{option.label}</Text></TouchableOpacity>)}
        <TextInput accessibilityLabel="Report details, optional" style={s.input} value={details} onChangeText={setDetails} editable={!busy} multiline maxLength={1000} placeholder="More details (optional)" placeholderTextColor="#796b63" />
        <TouchableOpacity accessibilityRole="checkbox" accessibilityState={{ checked: block }} disabled={busy} onPress={() => setBlock(value => !value)} style={s.option}><Text style={s.copy}>{block ? '☑' : '☐'} Also block this person and end any active match</Text></TouchableOpacity>
        {error ? <Text accessibilityLiveRegion="polite" style={s.error}>{error}</Text> : null}
        <TouchableOpacity accessibilityRole="button" disabled={busy || !reason} style={[s.submit, (busy || !reason) && s.disabled]} onPress={() => submit(true)}>{busy ? <ActivityIndicator color="#fff" /> : <Text style={s.submitText}>{block ? 'Report & block' : 'Send report'}</Text>}</TouchableOpacity>
    </ScreenSheet>
  </>;
}
const s = StyleSheet.create({
  sheet: { paddingVertical: 24, gap: 14 },
  actions: { flexDirection: 'row', gap: 20, flexWrap: 'wrap' }, link: { color: '#a63b35', fontWeight: '700', paddingVertical: 12 },
  title: { color: '#34251f', fontSize: 28, fontFamily: 'serif' }, copy: { color: '#574740', fontSize: 15, lineHeight: 23 },
  option: { padding: 13, borderWidth: 1, borderColor: '#eadbd0', borderRadius: 14 }, chosen: { borderColor: '#a63b35', backgroundColor: '#fff1e9' },
  input: { minHeight: 110, padding: 14, borderWidth: 1, borderColor: '#eadbd0', borderRadius: 14, color: '#34251f', textAlignVertical: 'top' },
  error: { color: '#a63b35' }, submit: { backgroundColor: '#a63b35', padding: 18, borderRadius: 28, alignItems: 'center' }, submitText: { color: '#fff', fontWeight: '700', fontSize: 16 }, disabled: { opacity: 0.5 },
});
