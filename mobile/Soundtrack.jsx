import React, { useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { ScreenSheet } from './ScreenLayout';

const days = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const dateLabel = week => new Date(week + 330 * 60000).toISOString().slice(0, 10);

function Button({ children, onPress, disabled }) {
  return <TouchableOpacity accessibilityRole="button" disabled={disabled} onPress={onPress} style={s.button}>
    <Text style={[s.link, disabled && s.muted]}>{children}</Text>
  </TouchableOpacity>;
}

export default function Soundtrack({ uid, matchId, name, summary, call }) {
  const [open, setOpen] = useState(false);
  const [page, setPage] = useState(null);
  const [weekday, setWeekday] = useState(0);
  const [title, setTitle] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const request = useRef(0);
  const lock = useRef(false);

  async function load(before) {
    const id = ++request.current;
    try {
      const { data } = await call('getSoundtrack', { matchId, ...(before === undefined ? {} : { before }) });
      if (request.current === id) {
        setPage(old => before === undefined ? data : { ...data, history: [...(old?.history || []), ...data.history] });
        setError('');
      }
    } catch (e) { if (request.current === id) { setError(e.message); if (e.status === 403) setPage(null); } }
  }
  useEffect(() => {
    if (open) void load();
    return () => { request.current++; };
  }, [open, summary?.version, matchId]);
  async function change(move) {
    if (lock.current || !page) return;
    lock.current = true; setBusy(true);
    let failure = '';
    try {
      await call('changeSoundtrack', { matchId, move, version: page.ritual.version, week: page.week, weekday,
        ...(move === 'pick' ? { title, note } : {}) });
      if (move === 'pick') { setTitle(''); setNote(''); }
    } catch (e) { failure = e.message; }
    await load();
    if (failure) setError(failure);
    lock.current = false; setBusy(false);
  }
  const ritual = page?.ritual;
  const state = ritual?.state;
  const canInvite = state === 'new' || (state === 'stopped' && ritual.actor === uid);
  const current = page?.history.find(row => row.week === page.week);
  const mine = current?.picks.some(pick => pick.uid === uid);
  const previous = page?.history.find(row => row.week === page.week - 7 * 86400000);
  const lastSong = previous?.picks.find(pick => pick.uid !== uid);
  const label = summary?.state === 'invited' && summary.actor !== uid ? 'Soundtrack invitation' : 'Sunday Soundtrack';
  return <><Button onPress={() => { setPage(null); setError(''); setOpen(true); }}>{label}</Button>
    <ScreenSheet visible={open} onRequestClose={() => setOpen(false)} contentStyle={s.content}>
        <Button onPress={() => setOpen(false)}>‹ Back to chat</Button>
        <Text style={s.heading}>Sunday Soundtrack</Text>
        {!page && !error ? <Text>Loading your soundtrack…</Text> : null}
        {error ? <><Text accessibilityLiveRegion="polite">{error}</Text><Button onPress={() => load()}>Refresh</Button></> : null}
        {canInvite ? <><Text>Trade one song a week with {name}. Which day should a new week begin?</Text>
          <View style={s.days}>{days.map((day, index) => <TouchableOpacity key={day} accessibilityRole="radio" accessibilityState={{selected: weekday === index}}
            style={[s.day, weekday === index && s.selected]} onPress={() => setWeekday(index)}><Text>{day}</Text></TouchableOpacity>)}</View>
          <Button disabled={busy} onPress={() => change('invite')}>Invite {name}</Button></> : null}
        {state === 'invited' ? <><Text>{ritual.actor === uid ? 'Invitation sent.' : name + ' invited you to trade songs.'} A new exchange starts every {days[ritual.weekday]} (India time).</Text>
          {ritual.actor !== uid && <Button disabled={busy} onPress={() => change('accept')}>Join soundtrack</Button>}
          <Button disabled={busy} onPress={() => change('stop')}>{ritual.actor === uid ? 'Cancel invitation' : 'Decline'}</Button></> : null}
        {(canInvite || state === 'invited') && <Text style={s.sub}>With message notifications enabled, the first pick can send one reminder per week. Either person can pause or stop.</Text>}
        {state === 'active' && <>
          <Text style={s.sub}>New picks every {days[ritual.weekday]} · India time</Text>
          {lastSong && <Text>Did “{lastSong.title}” stick with you? Tell {name} in this week’s note.</Text>}
          <Text style={s.prompt}>What song should {name} play on the way home?</Text>
          {mine || page.skipped ? <Text>{mine ? 'Your song is in the collection.' : 'You skipped this week.'}</Text> : <>
            <TextInput style={s.input} accessibilityLabel="Song title and artist" placeholder="Song title and artist" value={title} onChangeText={setTitle} maxLength={120}/>
            <TextInput style={s.input} accessibilityLabel="Why you chose it" placeholder="Why this song? (optional)" value={note} onChangeText={setNote} maxLength={240} multiline/>
            <Button disabled={busy || !title.trim()} onPress={() => change('pick')}>Share my song</Button>
            <Button disabled={busy} onPress={() => change('skip')}>Skip this week</Button></>}
          <Button disabled={busy} onPress={() => change('pause')}>Pause soundtrack</Button></>}
        {state === 'paused' && <><Text>{ritual.actor === uid ? 'You' : name} paused the soundtrack.</Text>
          {ritual.actor === uid && <Button disabled={busy} onPress={() => change('resume')}>Resume</Button>}</>}
        {['paused','active'].includes(state) && <Button disabled={busy} onPress={() => change('stop')}>Stop soundtrack</Button>}
        {state === 'stopped' && <Text>The soundtrack has ended. Past picks are still in this chat.</Text>}
        {page?.history.some(row => row.picks.length > 0) && <Text style={s.prompt}>Your shared collection</Text>}
        {page?.history.filter(row => row.picks.length).map(row => <View key={row.week} style={s.card}><Text style={s.sub}>Week of {dateLabel(row.week)}</Text>
          {row.picks.map(pick => <View key={pick.uid}><Text style={s.link}>{pick.title}</Text><Text>{pick.uid === uid ? 'You' : name}{pick.note ? ' · ' + pick.note : ''}</Text></View>)}</View>)}
        {page?.more && <Button onPress={() => load(page.history[page.history.length - 1].week)}>Earlier weeks</Button>}
    </ScreenSheet></>;
}
const s = StyleSheet.create({
  content: { paddingVertical: 24, gap: 14 },
  heading: { fontFamily: 'serif', fontSize: 32, color: '#34251f' }, prompt: { fontFamily: 'serif', fontSize: 22 },
  sub: { color: '#69574f' }, link: { color: '#963a36', fontWeight: '700' }, muted: { color: '#80736c' },
  days: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 }, day: { padding: 10, borderRadius: 14, backgroundColor: '#eee5dd' },
  selected: { backgroundColor: '#f9bdad' }, input: { padding: 12, borderWidth: 1, borderColor: '#bcaba1', borderRadius: 12 },
  card: { gap: 8, backgroundColor: '#fff', borderRadius: 14, padding: 16 }, button: { paddingVertical: 10 },
});
