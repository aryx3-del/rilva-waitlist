import React, { useEffect, useRef, useState } from 'react';
import { Alert, Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import RilvaLoading from './RilvaLoading';
import { REPORT_REASONS } from './shared/safety-options.mjs';

const supportEmail = 'fam@rilva.date';
const policies = 'https://rilva.date/safety.html';
const reportLabels = new Map(REPORT_REASONS.map(reason => [reason.value, reason.label]));
const formatDate = value => value === null ? '' : new Date(value).toLocaleDateString();

function openLink(url) {
  Linking.openURL(url).catch(() => Alert.alert('Couldn’t open the link', `You can contact Rilva at ${supportEmail}.`));
}

function Action({ label, onPress, disabled, expanded }) {
  return <Pressable accessibilityRole="button" accessibilityState={{ disabled: !!disabled, expanded }}
    disabled={disabled} onPress={onPress} style={styles.action}>
    <Text style={[styles.link, disabled && styles.disabled]}>{label}</Text>
  </Pressable>;
}

function SafetyHistory({ section, call, onUnblocked }) {
  const blocked = section === 'blocked';
  const [rows, setRows] = useState([]);
  const [next, setNext] = useState(null);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const active = useRef(false);
  const lock = useRef(false);

  async function run(label, operation) {
    if (lock.current || !active.current) return;
    lock.current = true;
    setBusy(label); setError('');
    try { await operation(); }
    catch (failure) {
      if (!active.current) return;
      if ([401, 403].includes(failure.status)) {
        setRows([]); setNext(null); setLoaded(false);
      }
      setError(failure.message || 'Couldn’t load your safety information. Try again.');
    }
    finally {
      lock.current = false;
      if (active.current) setBusy('');
    }
  }

  function load(cursor) {
    return run(blocked ? 'Loading blocked accounts…' : 'Loading report receipts…', async () => {
      const { data } = await call(blocked ? 'listBlockedProfiles' : 'listMyReportReceipts', cursor ? { cursor } : {});
      if (!active.current) return;
      const items = blocked ? data.blocks : data.receipts;
      setRows(previous => cursor ? [...previous, ...items] : items);
      setNext(data.nextCursor || null); setLoaded(true);
    });
  }

  useEffect(() => {
    active.current = true;
    void load();
    return () => { active.current = false; };
  }, []);

  function confirmUnblock(row) {
    const name = row.name || `blocked member ${row.reference}`;
    Alert.alert(`Unblock ${name}?`, 'You may see each other in Discover again if you’re eligible. Any previous match, chat, or date plan stays closed.', [
      { text: 'Keep blocked', style: 'cancel' },
      { text: 'Unblock', onPress: () => run('Unblocking…', async () => {
        await call('unblockProfile', { targetUid: row.targetUid, blockedAt: row.blockedAt });
        onUnblocked();
        if (!active.current) return;
        setRows(previous => previous.filter(item => item.targetUid !== row.targetUid));
      }) },
    ]);
  }

  return <View style={styles.panel}>
    <Text accessibilityRole="header" style={styles.heading}>{blocked ? 'Blocked accounts' : 'Your reports'}</Text>
    <Text style={styles.copy}>{blocked
      ? 'Use Block from a profile or chat to hide someone from your introductions and inbox.'
      : 'Your latest 20 report receipts are available for up to 30 days. They’re visible only to your account.'}</Text>
    {rows.map(row => blocked
      ? <View key={row.targetUid} style={styles.item}>
        <Text style={styles.itemTitle}>{row.name || `Blocked member · ${row.reference}`}</Text>
        {row.blockedAt !== null && <Text style={styles.copy}>Blocked {formatDate(row.blockedAt)}</Text>}
        <Action label="Unblock" disabled={!!busy} onPress={() => confirmUnblock(row)} />
      </View>
      : <View key={row.id} style={styles.item}>
        <Text style={styles.itemTitle}>{reportLabels.get(row.reason) || 'Member report'}</Text>
        <Text style={styles.copy}>{row.status === 'reviewed' ? 'Reviewed' : 'Received'}{row.submittedAt !== null ? ` · ${formatDate(row.submittedAt)}` : ''}</Text>
        <Action label="Ask support about this report" onPress={() => openLink(
          `mailto:${supportEmail}?subject=${encodeURIComponent('Rilva report ' + row.id)}`
        )} />
      </View>)}
    {loaded && !rows.length && !next && <Text style={styles.copy}>{blocked ? 'You haven’t blocked anyone.' : 'You have no recent report receipts.'}</Text>}
    {busy ? <RilvaLoading compact label={busy} /> : null}
    {error ? <Text accessibilityLiveRegion="polite" style={styles.error}>{error}</Text> : null}
    {loaded || error ? <Action label={error ? 'Retry' : 'Refresh'} disabled={!!busy} onPress={() => load()} /> : null}
    {next && <Action label="Show more blocked accounts" disabled={!!busy} onPress={() => load(next)} />}
  </View>;
}

export default function SafetySupport({ call, onUnblocked }) {
  const [section, setSection] = useState(null);
  return <View style={styles.screen}>
    <View style={styles.panel}>
      <Action label="Blocked accounts" expanded={section === 'blocked'} onPress={() => setSection(value => value === 'blocked' ? null : 'blocked')} />
      <Action label="Your reports" expanded={section === 'reports'} onPress={() => setSection(value => value === 'reports' ? null : 'reports')} />
      <Action label="Contact support" onPress={() => openLink(`mailto:${supportEmail}`)} />
      <Action label="Community rules" onPress={() => openLink(`${policies}#rules`)} />
      <Action label="Privacy notice" onPress={() => openLink(`${policies}#privacy`)} />
    </View>
    {section && <SafetyHistory key={section} section={section} call={call} onUnblocked={onUnblocked} />}
  </View>;
}

const styles = StyleSheet.create({
  screen: { gap: 12 },
  panel: { gap: 6, padding: 15, borderRadius: 19, borderWidth: 1, borderColor: '#ead8cc', backgroundColor: '#fffaf5' },
  heading: { fontFamily: 'serif', fontSize: 23, color: '#34251f' },
  copy: { color: '#69564e', fontSize: 13, lineHeight: 20 },
  item: { gap: 4, marginTop: 6, padding: 12, borderRadius: 13, backgroundColor: '#f5eae2' },
  itemTitle: { color: '#34251f', fontSize: 15, fontWeight: '700' },
  action: { minHeight: 44, paddingVertical: 9, alignSelf: 'stretch', justifyContent: 'center' },
  link: { color: '#a63b35', fontWeight: '700', fontSize: 14 },
  disabled: { opacity: 0.5 },
  error: { color: '#942f32', fontSize: 13, lineHeight: 19 },
});
