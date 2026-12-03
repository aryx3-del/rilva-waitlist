import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { DATE_ACTIVITIES, localPlanTime, validateDatePlan } from './shared/date-plan.mjs';
import RilvaLoading from './RilvaLoading';
import { ScreenSheet } from './ScreenLayout';

const day = date => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
const clock = date => `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
const nonce = () => `plan_${Date.now().toString(36)}_${Math.random().toString(36).slice(2)}_${Math.random().toString(36).slice(2)}`;
const displayTime = startsAt => new Date(startsAt).toLocaleString(undefined,
  { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

export default function DatePlans({ uid, matchId, name, call, foreground }) {
  const [open, setOpen] = useState(false), [plan, setPlan] = useState(null), [loaded, setLoaded] = useState(false), [loading, setLoading] = useState(false);
  const [error, setError] = useState(''), [busy, setBusy] = useState(false), [editing, setEditing] = useState(false), [unavailable, setUnavailable] = useState(false);
  const [activity, setActivity] = useState('Coffee'), [venue, setVenue] = useState(''), [city, setCity] = useState('');
  const [date, setDate] = useState(day(new Date(Date.now() + 86400000))), [time, setTime] = useState('17:00'), [budget, setBudget] = useState('500'), [note, setNote] = useState(''), [publicPlace, setPublicPlace] = useState(false), [baseVersion, setBaseVersion] = useState(0);
  const request = useRef(0), lock = useRef(false), proposal = useRef(null);
  const invalidatePlan = useCallback(() => {
    setPlan(null); setLoaded(false); setUnavailable(true); setEditing(false);
  }, []);
  const refresh = useCallback(async (showLoading = false) => {
    if (lock.current) return;
    const current = ++request.current;
    if (showLoading) { setLoading(true); setError(''); }
    try {
      const result = (await call('getDatePlan', { matchId })).data;
      if (current === request.current) { setPlan(result.plan); setLoaded(true); }
    } catch (failure) {
      if (current !== request.current) return;
      setLoaded(false);
      if (showLoading) setError(failure.message || 'Could not load the plan.');
      if (failure.status === 403) invalidatePlan();
    } finally { if (current === request.current) setLoading(false); }
  }, [call, invalidatePlan, matchId]);
  useEffect(() => {
    if (!foreground || unavailable) return;
    let stopped = false, timer;
    const tick = async (first = false) => {
      await refresh(first && open);
      if (!stopped) timer = setTimeout(tick, open ? 15000 : 30000);
    };
    void tick(true);
    return () => { stopped = true; clearTimeout(timer); };
  }, [foreground, open, refresh, unavailable]);
  useEffect(() => () => { request.current++; }, []);

  function edit() {
    const previousTime = plan && new Date(plan.startsAt);
    const future = previousTime && previousTime.getTime() > Date.now() + 600000;
    setBaseVersion(plan?.version || 0); setActivity(plan?.activity || 'Coffee'); setVenue(plan?.venue || ''); setCity(plan?.city || '');
    setDate(day(future ? previousTime : new Date(Date.now() + 86400000))); setTime(future ? clock(previousTime) : '17:00');
    setBudget(String(plan?.budgetPerPerson ?? 500)); setNote(plan?.note || ''); setPublicPlace(false); setEditing(true); setError(''); proposal.current = null;
  }
  async function mutate(action, data) {
    if (lock.current || unavailable || !loaded) return;
    lock.current = true; setBusy(true); setLoading(false); setError(''); const current = ++request.current;
    let reload = false;
    try {
      const result = (await call(action, { matchId, ...data })).data;
      if (current === request.current) { setPlan(result.plan); setLoaded(true); setEditing(false); }
    } catch (failure) {
      if (current !== request.current) return;
      if (failure.status === 403) invalidatePlan();
      else reload = true;
      setError(failure.message || 'Could not update the plan.');
    } finally {
      lock.current = false;
      if (current === request.current) {
        setBusy(false);
        if (reload) void refresh();
      }
    }
  }
  function propose() {
    const startsAt = localPlanTime(date, time);
    const data = { activity, venue, city, startsAt: startsAt || '', budgetPerPerson: budget.trim() ? Number(budget) : NaN, note, publicPlace, expectedVersion: baseVersion };
    const invalid = validateDatePlan(data); if (invalid) { setError(invalid); return; }
    const content = JSON.stringify(data);
    if (proposal.current?.content !== content) proposal.current = { content, id: nonce() };
    void mutate('proposeDatePlan', { ...data, clientId: proposal.current.id });
  }
  const changed = baseVersion !== (plan?.version || 0);
  const activePlan = loaded && plan && ['proposed', 'confirmed'].includes(plan.state);
  const confirmed = activePlan && plan.state === 'confirmed';
  const ownProposal = plan?.proposedBy === uid;
  const stateLabel = plan?.state === 'confirmed' ? 'Both confirmed'
    : plan?.state === 'proposed' ? ownProposal ? `Waiting for ${name}` : 'Your response is needed'
      : plan?.state === 'declined' ? 'Proposal declined' : 'Plan cancelled';

  if (unavailable && !open) return null;
  return <>
    <TouchableOpacity accessibilityRole="button" onPress={() => { setEditing(false); setOpen(true); setError(''); }}
      style={[s.entry, confirmed && s.pinned]}>
      <View style={s.calendar} accessible={false}><Text allowFontScaling={false} style={s.calendarMark}>{confirmed ? '✓' : '◷'}</Text></View>
      <View style={s.entryDetails}>
        <Text style={s.eyebrow}>{confirmed ? 'Pinned date plan' : 'Date plan'}</Text>
        <Text numberOfLines={1} style={s.entryTitle}>{activePlan ? plan.venue : loaded && plan ? stateLabel : 'Plan a date together'}</Text>
        {activePlan && <Text style={s.entryMeta}>{displayTime(plan.startsAt)} · {stateLabel}</Text>}
      </View>
      <Text style={s.entryAction} accessible={false}>{activePlan || plan ? 'View ›' : 'Plan ›'}</Text>
    </TouchableOpacity>
    <ScreenSheet visible={open} onRequestClose={() => { if (!busy) setOpen(false); }} contentStyle={s.sheet}>
        <TouchableOpacity accessibilityRole="button" disabled={busy} onPress={() => { setOpen(false); setEditing(false); }}><Text style={s.link}>← Back to your conversation</Text></TouchableOpacity>
        <Text accessibilityRole="header" style={s.title}>Date plan with {name}</Text>
        <Text style={s.copy}>Pick a public place. When you both agree, Rilva pins the plan in this chat.</Text>
        {loading ? <RilvaLoading compact={loaded} label={loaded ? 'Refreshing your date plan…' : 'Loading your date plan…'} /> : null}
        {unavailable ? <Text accessibilityLiveRegion="polite" style={s.error}>This plan is no longer available.</Text> : null}
        {!loaded && !loading && !unavailable && !error ? <Text style={s.copy}>Couldn’t load your date plan. Try refreshing.</Text> : null}
        {plan && !unavailable ? <View style={[s.card, confirmed && s.pinned]}>
          <Text accessibilityLiveRegion="polite" style={s.state}>{stateLabel}</Text>
          <Text style={s.heading}>{plan.activity} · {plan.venue}</Text><Text style={s.copy}>{plan.city}</Text>
          <Text style={s.copy}>{displayTime(plan.startsAt)} · your phone’s time zone</Text>
          <Text style={s.copy}>₹{plan.budgetPerPerson.toLocaleString('en-IN')} per person · estimate only</Text>
          {plan.note ? <Text style={s.copy}>{plan.note}</Text> : null}
          <Text style={s.muted}>{ownProposal ? 'You proposed these details.' : `${name} proposed these details.`} Changing a plan asks for confirmation again.</Text>
          {plan.state === 'proposed' && !ownProposal && loaded && !editing ? <View style={s.row}>
            <TouchableOpacity accessibilityRole="button" disabled={busy} style={s.primary} onPress={() => Alert.alert('Confirm this plan?', 'Confirm only if you agree to the venue, time and estimated budget shown.', [{ text: 'Review again', style: 'cancel' }, { text: 'Confirm', onPress: () => mutate('respondDatePlan', { version: plan.version, response: 'confirm' }) }])}><Text style={s.primaryText}>Confirm plan</Text></TouchableOpacity>
            <TouchableOpacity accessibilityRole="button" disabled={busy} onPress={() => mutate('respondDatePlan', { version: plan.version, response: 'decline' })}><Text style={s.link}>Decline</Text></TouchableOpacity>
          </View> : null}
          {activePlan && !editing ? <TouchableOpacity accessibilityRole="button" disabled={busy} onPress={() => Alert.alert('Cancel this plan?', 'Both people will see that the plan is cancelled. You can propose a different plan later.', [{ text: 'Keep plan', style: 'cancel' }, { text: 'Cancel plan', style: 'destructive', onPress: () => mutate('cancelDatePlan', { version: plan.version }) }])}><Text style={s.link}>Cancel this plan</Text></TouchableOpacity> : null}
        </View> : loaded && !unavailable ? <Text style={s.copy}>No plan yet. Start with a low-pressure public place.</Text> : null}
        {loaded && !unavailable && !editing ? <TouchableOpacity accessibilityRole="button" disabled={busy} style={s.secondary} onPress={edit}><Text style={s.secondaryText}>{activePlan ? 'Suggest a change' : 'Propose a date'}</Text></TouchableOpacity> : null}
        {editing && !unavailable ? <View style={s.card}>
          <Text style={s.heading}>Your proposal</Text>
          <View style={s.row}>{DATE_ACTIVITIES.map(value => <TouchableOpacity key={value} accessibilityRole="radio" accessibilityState={{ checked: activity === value }} style={[s.chip, activity === value && s.selected]} disabled={busy} onPress={() => setActivity(value)}><Text style={s.copy}>{value}</Text></TouchableOpacity>)}</View>
          <TextInput accessibilityLabel="Public venue name" style={s.input} value={venue} onChangeText={setVenue} placeholder="Public venue name (no home addresses)" placeholderTextColor="#796b63" maxLength={100} editable={!busy} />
          <TextInput accessibilityLabel="City" style={s.input} value={city} onChangeText={setCity} placeholder="City" placeholderTextColor="#796b63" maxLength={60} editable={!busy} />
          <TextInput accessibilityLabel="Date, year-month-day" style={s.input} value={date} onChangeText={setDate} placeholder="YYYY-MM-DD" placeholderTextColor="#796b63" maxLength={10} editable={!busy} />
          <TextInput accessibilityLabel="Local time, 24-hour format" style={s.input} value={time} onChangeText={setTime} placeholder="HH:MM (24-hour local time)" placeholderTextColor="#796b63" maxLength={5} editable={!busy} />
          <Text style={s.muted}>Date: YYYY-MM-DD · Time: HH:MM, in your phone’s time zone.</Text>
          <TextInput accessibilityLabel="Estimated rupee budget per person" style={s.input} value={budget} onChangeText={setBudget} placeholder="Estimated ₹ budget per person" placeholderTextColor="#796b63" keyboardType="number-pad" maxLength={6} editable={!busy} />
          <TextInput accessibilityLabel="Shared note, optional" style={s.input} value={note} onChangeText={setNote} placeholder="Shared note (optional)" placeholderTextColor="#796b63" multiline maxLength={300} editable={!busy} />
          <TouchableOpacity accessibilityRole="checkbox" accessibilityState={{ checked: publicPlace, disabled: busy }} disabled={busy} onPress={() => setPublicPlace(value => !value)}><Text style={s.copy}>{publicPlace ? '☑' : '☐'} This is a public meeting place. Rilva has not vetted the venue.</Text></TouchableOpacity>
          {changed ? <><Text accessibilityLiveRegion="polite" style={s.error}>The plan changed while you were editing. Review the latest plan before making another proposal.</Text><TouchableOpacity accessibilityRole="button" onPress={() => setEditing(false)}><Text style={s.link}>Review latest details</Text></TouchableOpacity></> : null}
          <TouchableOpacity accessibilityRole="button" style={[s.primary, (busy || changed || !loaded) && s.disabled]} disabled={busy || changed || !loaded} onPress={propose}><Text style={s.primaryText}>Send proposal</Text></TouchableOpacity>
          <TouchableOpacity accessibilityRole="button" disabled={busy} onPress={() => setEditing(false)}><Text style={s.link}>Discard draft</Text></TouchableOpacity>
        </View> : null}
        {busy ? <RilvaLoading compact label="Updating your date plan…" /> : null}
        {error ? <Text accessibilityLiveRegion="polite" style={s.error}>{error}</Text> : null}
        {!unavailable ? <TouchableOpacity accessibilityRole="button" disabled={busy || loading} onPress={() => refresh(true)}><Text style={s.link}>Refresh plan</Text></TouchableOpacity> : null}
        <Text style={s.muted}>Either person can cancel. Blocking or unmatching cancels active plans and removes access.</Text>
    </ScreenSheet>
  </>;
}
const s = StyleSheet.create({
  sheet: { paddingVertical: 24, gap: 16 }, title: { color: '#34251f', fontSize: 30, fontFamily: 'serif' },
  eyebrow: { color: '#804349', fontSize: 11, letterSpacing: 1.3, textTransform: 'uppercase', fontWeight: '700' },
  entry: { marginHorizontal: 18, marginTop: 8, padding: 11, flexDirection: 'row', alignItems: 'center', gap: 9, borderWidth: 1, borderColor: '#eadbd0', borderRadius: 16, backgroundColor: '#fff9f4' },
  pinned: { backgroundColor: '#f1efe5', borderColor: '#d4ddcc' },
  calendar: { width: 35, height: 35, borderRadius: 12, backgroundColor: '#f0ded7', alignItems: 'center', justifyContent: 'center' },
  calendarMark: { color: '#673d3d', fontSize: 19, fontWeight: '700' },
  entryDetails: { flex: 1, minWidth: 0, gap: 3 },
  entryTitle: { color: '#34251f', fontWeight: '700', fontSize: 14 },
  entryMeta: { color: '#66564e', fontSize: 12, lineHeight: 17 },
  entryAction: { flexShrink: 1, color: '#673d3d', fontWeight: '700', fontSize: 13 },
  heading: { fontSize: 21, color: '#34251f', fontFamily: 'serif' }, copy: { fontSize: 14, lineHeight: 23, color: '#66564e' }, muted: { fontSize: 12, lineHeight: 19, color: '#796b63' }, state: { fontSize: 13, fontWeight: '700', color: '#a63b35' },
  card: { padding: 18, gap: 14, borderWidth: 1, borderColor: '#eadbd0', borderRadius: 22, backgroundColor: '#fff' }, row: { flexDirection: 'row', alignItems: 'center', gap: 14, flexWrap: 'wrap' },
  input: { borderWidth: 1, borderColor: '#eadbd0', padding: 14, borderRadius: 14, color: '#34251f', fontSize: 15 }, chip: { borderWidth: 1, borderColor: '#eadbd0', padding: 10, borderRadius: 18 }, selected: { borderColor: '#a63b35', backgroundColor: '#fff1e9' },
  primary: { padding: 16, backgroundColor: '#a63b35', borderRadius: 25, alignItems: 'center' }, primaryText: { color: '#fff', fontSize: 15, fontWeight: '700' }, link: { color: '#a63b35', fontSize: 12, paddingVertical: 10, fontWeight: '700' }, error: { color: '#a63b35', fontSize: 13, lineHeight: 20 },
  secondary: { minHeight: 44, padding: 11, borderRadius: 20, borderWidth: 1, borderColor: '#d7b8ac', justifyContent: 'center', alignItems: 'center' },
  secondaryText: { color: '#804349', fontSize: 14, fontWeight: '700' },
  disabled: { opacity: 0.55 },
});
