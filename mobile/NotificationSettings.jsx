import React, { useEffect, useRef, useState } from 'react';
import { AppState, StyleSheet, Switch, Text, TouchableOpacity, View } from 'react-native';
import { activateNotificationSession, notificationModule, registerNotifications, supportsPush, unregisterNotifications } from './notifications';

export default function NotificationSettings({ uid, call, onOpenMessages, visible }) {
  const [prefs, setPrefs] = useState({ messages: false, matches: false });
  const [busy, setBusy] = useState(true);
  const [message, setMessage] = useState('');
  const [loaded, setLoaded] = useState(false);
  const callback = useRef(onOpenMessages);
  callback.current = onOpenMessages;
  useEffect(() => {
    activateNotificationSession(uid);
    let active = true;
    let refreshToken;
    let tap;
    let state;
    async function sync() {
      try {
        const result = (await call('getNotificationPreferences')).data;
        if (!active) return;
        setPrefs(result); setLoaded(true);
        if (supportsPush && (result.messages || result.matches)) await registerNotifications(call, uid);
      } catch (error) { if (active) setMessage(error.message); }
      finally { if (active) setBusy(false); }
    }
    void sync();
    if (supportsPush) void notificationModule().then(async module => {
      if (!active) return;
      // Suppress foreground alerts; the open inbox already refreshes messages.
      module.setNotificationHandler({ handleNotification: async () => ({ shouldShowBanner: false, shouldShowList: false, shouldPlaySound: false, shouldSetBadge: false }) });
      const open = response => { if (active && ['match', 'message', 'soundtrack'].includes(response?.notification?.request?.content?.data?.type)) callback.current(); };
      tap = module.addNotificationResponseReceivedListener(open);
      const last = await module.getLastNotificationResponseAsync();
      if (last && active) { open(last); await module.clearLastNotificationResponseAsync(); }
      if (!active) return;
      refreshToken = module.addPushTokenListener(() => { void sync(); });
      state = AppState.addEventListener('change', value => { if (value === 'active') void sync(); });
    }).catch(error => { if (active) setMessage(error.message); });
    return () => { active = false; refreshToken?.remove(); tap?.remove(); state?.remove(); };
  }, [uid, call]);

  async function save(next) {
    if (busy || !loaded) return;
    setBusy(true); setMessage('');
    try {
      if (next.messages || next.matches) await registerNotifications(call, uid, true);
      await call('setNotificationPreferences', next);
      setPrefs(next);
      if (!next.messages && !next.matches) await unregisterNotifications(call, uid);
      setMessage(next.messages || next.matches ? 'Notification preferences saved.' : 'Notifications are off.');
    } catch (error) { setMessage(error.message); }
    finally { setBusy(false); }
  }

  if (!visible) return null;
  return <View style={s.card}><Text style={s.title}>Keep a little connection.</Text><Text style={s.copy}>Optional alerts for messages and mutual matches. Notifications show a generic message, without names or chat text.</Text>
    {supportsPush ? <>
      <View style={s.row}><Text style={s.label}>Messages and shared song picks</Text><Switch accessibilityLabel="New message notifications" disabled={busy || !loaded} value={prefs.messages} onValueChange={messages => save({ ...prefs, messages })} trackColor={{ true: '#e4483d' }} /></View>
      <View style={s.row}><Text style={s.label}>Mutual matches</Text><Switch accessibilityLabel="Mutual match notifications" disabled={busy || !loaded} value={prefs.matches} onValueChange={matches => save({ ...prefs, matches })} trackColor={{ true: '#e4483d' }} /></View>
    </> : <Text style={s.copy}>Available in the installed Rilva build. Expo Go supports chat, but cannot receive these push notifications.</Text>}
    {message ? <Text accessibilityLiveRegion="polite" style={s.copy}>{message}</Text> : null}
    {!loaded && !busy ? <TouchableOpacity onPress={async () => { setBusy(true); try { setPrefs((await call('getNotificationPreferences')).data); setLoaded(true); setMessage(''); } catch (error) { setMessage(error.message); } finally { setBusy(false); } }}><Text style={s.link}>Retry loading preferences</Text></TouchableOpacity> : null}
  </View>;
}
const s = StyleSheet.create({ card: { padding: 18, marginTop: 20, borderWidth: 1, borderColor: '#eadbd0', borderRadius: 20, backgroundColor: '#fffdfa' }, title: { color: '#34251f', fontFamily: 'serif', fontSize: 21 }, copy: { color: '#796b63', fontSize: 11, lineHeight: 17, marginTop: 10 }, row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: 14 }, label: { color: '#34251f', fontSize: 13 }, link: { color: '#a63b35', fontWeight: '700', paddingVertical: 12 } });
