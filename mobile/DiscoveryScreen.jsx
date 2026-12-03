import React, { useCallback, useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { ProtectedPhoto } from './PhotoProfiles';
import ProfileBadges from './ProfileBadges';
import SafetyActions from './SafetyActions';
import RilvaLoading from './RilvaLoading';

const INTENTIONS = ['Meaningful', 'Exploring', 'Meeting people'];

function Button({ children, onPress, primary, disabled, label }) {
  return <Pressable accessibilityRole="button" accessibilityLabel={label} disabled={disabled} onPress={onPress}
    style={({ pressed }) => [styles.button, primary && styles.primary, (pressed || disabled) && styles.dimmed]}>
    <Text style={[styles.buttonText, primary && styles.primaryText]}>{children}</Text>
  </Pressable>;
}

function DiscoveryPortrait({ card, next, viewerUid, getToken, onOpen }) {
  const [settled, setSettled] = useState([]);
  const [expired, setExpired] = useState(null);
  const settle = useCallback(id => {
    setSettled(previous => previous.includes(id) ? previous : [...previous.slice(-1), id]);
  }, []);
  const photo = card.photos[0];
  const nextPhotoId = next?.photos?.[0]?.id;
  const preload = !!nextPhotoId && settled.includes(photo.id) && expired !== photo.id;
  useEffect(() => {
    if (!preload) return;
    const timer = setTimeout(() => {
      setExpired(photo.id);
      setSettled(previous => previous.filter(id => id !== nextPhotoId));
    }, 20000);
    return () => clearTimeout(timer);
  }, [preload, photo.id, nextPhotoId]);
  // Mount one photo ahead after the current load settles. Keep that same
  // protected view mounted when it becomes the visible portrait.
  const people = preload ? [card, next] : [card];

  return <Pressable accessibilityRole="button" accessibilityLabel={`View ${card.name}’s profile`} onPress={() => onOpen(card.uid)} style={styles.portrait}>
    {people.map((person, index) => <View key={`${person.uid}:${person.photos[0].id}`} style={[StyleSheet.absoluteFill, index > 0 && styles.offscreenPortrait]}
      accessibilityElementsHidden={index > 0} importantForAccessibility={index > 0 ? 'no-hide-descendants' : 'auto'} pointerEvents="none">
      <ProtectedPhoto viewerUid={viewerUid} ownerUid={person.uid} photo={person.photos[0]} getToken={getToken}
        size="card" style={StyleSheet.absoluteFill} onSettled={settle} loadingLabel="Loading photo…" preloading={index > 0} />
    </View>)}
  </Pressable>;
}

export default function DiscoveryScreen({
  search, query, setQuery, intention, setIntention, cards, index, setIndex, uid, getToken,
  status, feedError, loadingProfile, profileError, published, hasProfile, busy, signalingUid,
  onSearch, onEdit, onResume, onRefresh, hasMore, onMore, onOpen, onSignal, onPass, call, onBlocked,
}) {
  const words = query.normalize('NFKC').toLocaleLowerCase().trim().split(/\s+/).filter(Boolean);
  const results = search ? cards.filter(card => {
    const fields = [card.city, card.intention, card.pace, ...(card.interests || [])].join(' ').normalize('NFKC').toLocaleLowerCase();
    return (!intention || card.intention === intention) && words.every(word => fields.includes(word));
  }) : cards;
  const position = Math.min(index, Math.max(0, results.length - 1));
  const card = results[position];
  const interests = card?.sharedInterests || [];
  const reasons = (card?.reasons || []).filter(reason => !interests.length || !/^\d+ shared interests?$/.test(reason));
  const filtered = !!words.length || !!intention;
  const hasResults = status === 'ready' || status === 'refreshing' || status === 'stale';

  return <View style={styles.screen}>
    {!search && <View style={styles.actions}>
      <Button onPress={onSearch}>Search introductions</Button>
      <Button onPress={onEdit}>Preferences</Button>
    </View>}

    {loadingProfile ? <RilvaLoading label="Loading your profile…" />
      : profileError ? <View style={styles.empty}>
        <Text accessibilityRole="header" style={styles.heading}>Your profile couldn’t load</Text>
        <Button onPress={onEdit}>Review profile</Button>
      </View> : !published ? <View style={styles.empty}>
        <Text accessibilityRole="header" style={styles.heading}>{hasProfile ? 'Discovery is paused' : 'Make your first introduction'}</Text>
        <Text style={styles.copy}>{hasProfile ? 'Resume discovery to see eligible profiles again.' : 'Publish your profile to meet people who fit your preferences.'}</Text>
        <Button primary disabled={busy} onPress={hasProfile ? onResume : onEdit}>{hasProfile ? 'Resume discovery' : 'Set up my profile'}</Button>
      </View> : <>
        {search && <View style={styles.searchBox}>
          <TextInput accessibilityLabel="Search eligible introductions" value={query} onChangeText={setQuery}
            placeholder="City, interest, intention or pace" placeholderTextColor="#755c53" returnKeyType="search"
            autoCorrect={false} maxLength={100} style={styles.search} />
          <View style={styles.actions}>
            {INTENTIONS.map(value => <Pressable key={value} accessibilityRole="button" accessibilityState={{ selected: intention === value }}
              style={[styles.filter, intention === value && styles.selectedFilter]} onPress={() => setIntention(intention === value ? '' : value)}>
              <Text style={[styles.buttonText, intention === value && styles.primaryText]}>{value}</Text>
            </Pressable>)}
          </View>
          <View style={styles.resultBar}>
            <Text accessibilityLiveRegion="polite" style={styles.copy}>{hasResults ? `${results.length} ${results.length === 1 ? 'introduction' : 'introductions'}` : 'Search your eligible introductions'}</Text>
            {filtered && <Button onPress={() => { setQuery(''); setIntention(''); }}>Clear filters</Button>}
          </View>
        </View>}

        {status === 'loading' || status === 'idle' ? <RilvaLoading label="Loading introductions…" />
          : status === 'error' ? <View style={styles.empty}>
            <Text accessibilityRole="header" style={styles.heading}>Introductions couldn’t load</Text>
            {feedError ? <Text style={styles.copy}>{feedError}</Text> : null}
            <Button primary onPress={onRefresh}>Try again</Button>
          </View> : !results.length ? <View style={styles.empty}>
            <Text accessibilityRole="header" style={styles.heading}>{search && filtered ? 'No results for these filters' : 'You’re caught up'}</Text>
            <Text style={styles.copy}>{search && filtered ? 'Try a different city, interest, or dating intention.' : 'New introductions appear as eligible members join.'}</Text>
            {(!search || !filtered) && status !== 'stale' && <Button disabled={status === 'refreshing'} onPress={onRefresh}>Check for introductions</Button>}
          </View> : search ? results.map(person => <Pressable key={person.uid} accessibilityRole="button"
            accessibilityLabel={`View ${person.name}’s profile`} onPress={() => onOpen(person.uid)} style={styles.result}>
            <View style={styles.monogram}><Text accessible={false} allowFontScaling={false} style={styles.initial}>{Array.from(person.name || 'R')[0].toUpperCase()}</Text></View>
            <View style={styles.flex}>
              <Text numberOfLines={1} style={styles.resultName}>{person.name}{person.age ? ', ' + person.age : ''}</Text>
              <Text numberOfLines={1} style={styles.copy}>{[person.city, person.intention].filter(Boolean).join(' · ')}</Text>
              {!!person.interests?.length && <Text numberOfLines={1} style={styles.copy}>{person.interests.slice(0, 3).join(' · ')}</Text>}
            </View>
            <Text accessible={false} style={styles.chevron}>›</Text>
          </Pressable>) : <>
            <View style={styles.resultBar}>
              <Text accessibilityLiveRegion="polite" style={styles.copy}>Introduction {position + 1} of {results.length}</Text>
              <View style={styles.actions}>
                <Button label="Previous introduction" onPress={() => setIndex(position - 1)} disabled={position === 0}>‹</Button>
                <Button label="Next introduction" onPress={() => setIndex(position + 1)} disabled={position === results.length - 1}>›</Button>
              </View>
            </View>
            <View style={styles.card}>
              {card.photos?.length ? <DiscoveryPortrait key={uid} card={card} next={results[position + 1]} viewerUid={uid} getToken={getToken} onOpen={onOpen} /> : null}
              <View style={styles.cardBody}>
                <Text accessibilityRole="header" style={styles.name}>{card.name}{card.age ? ', ' + card.age : ''}</Text>
                <Text style={styles.copy}>{[card.city, card.intention].filter(Boolean).join(' · ')}</Text>
                <ProfileBadges badges={card.badges} variant="profile" />
                {!!(interests.length || reasons.length) && <View style={styles.common}>
                  <Text accessibilityRole="header" style={styles.heading}>What you have in common</Text>
                  {!!interests.length && <Text style={styles.copy}>{interests.join(' · ')}</Text>}
                  {!!reasons.length && <Text style={styles.copy}>{reasons.join(' · ')}</Text>}
                </View>}
                <Button onPress={() => onOpen(card.uid)}>View full profile</Button>
                <View style={styles.actions}>
                  <Button disabled={busy} onPress={() => onPass(card.uid)}>Pass</Button>
                  <Button primary disabled={busy} onPress={() => onSignal(card.uid)}>Send a Signal</Button>
                </View>
                {signalingUid === card.uid && <RilvaLoading compact label="Sending your Signal…" />}
                <SafetyActions key={card.uid} targetUid={card.uid} call={call} onBlocked={() => onBlocked(card.uid)} />
              </View>
            </View>
          </>}
        {hasMore && status !== 'loading' && <Button primary disabled={status === 'refreshing'} onPress={onMore}>Discover more people</Button>}
        {status === 'refreshing' && <RilvaLoading compact label="Refreshing introductions…" />}
        {status === 'stale' && <View style={styles.resultBar}>
          <Text accessibilityLiveRegion="polite" style={styles.copy}>Couldn’t refresh introductions.</Text>
          <Button onPress={onRefresh}>Try again</Button>
        </View>}
      </>}
  </View>;
}

const styles = StyleSheet.create({
  screen: { gap: 12 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 7 },
  flex: { flex: 1, minWidth: 0 },
  button: { minHeight: 44, minWidth: 44, paddingHorizontal: 12, justifyContent: 'center', alignItems: 'center', borderRadius: 14, borderWidth: 1, borderColor: '#e5d3c7', backgroundColor: '#fff9f4' },
  buttonText: { color: '#673d3d', fontWeight: '700', fontSize: 13 },
  primary: { backgroundColor: '#673d3d', borderColor: '#673d3d' },
  primaryText: { color: '#fffaf6' },
  dimmed: { opacity: 0.5 },
  empty: { borderRadius: 20, padding: 17, gap: 10, backgroundColor: '#f6e9e1' },
  heading: { color: '#38241f', fontFamily: 'serif', fontSize: 20 },
  copy: { color: '#6e5047', lineHeight: 20, fontSize: 13 },
  searchBox: { borderRadius: 18, padding: 12, gap: 10, backgroundColor: '#f6e9e1' },
  search: { borderRadius: 12, borderColor: '#e5d3c7', borderWidth: 1, backgroundColor: '#fffaf5', color: '#38241f', minHeight: 46, paddingHorizontal: 12 },
  filter: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 9, borderRadius: 14, borderWidth: 1, borderColor: '#d9c2b5' },
  selectedFilter: { backgroundColor: '#673d3d', borderColor: '#673d3d' },
  resultBar: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center', justifyContent: 'space-between' },
  result: { borderRadius: 16, borderColor: '#e5d3c7', borderWidth: 1, backgroundColor: '#fffaf5', flexDirection: 'row', alignItems: 'center', padding: 11, gap: 11 },
  resultName: { color: '#38241f', fontSize: 17, fontWeight: '700' },
  monogram: { width: 44, height: 44, borderRadius: 22, backgroundColor: '#f2dfd5', alignItems: 'center', justifyContent: 'center' },
  initial: { color: '#673d3d', fontFamily: 'serif', fontSize: 23 },
  chevron: { color: '#673d3d', fontSize: 23 },
  card: { borderRadius: 24, overflow: 'hidden', borderWidth: 1, borderColor: '#e5d3c7', backgroundColor: '#fffaf5' },
  portrait: { width: '100%', aspectRatio: 1, maxHeight: 365 },
  offscreenPortrait: { opacity: 0 },
  cardBody: { padding: 15, gap: 8 },
  name: { fontFamily: 'serif', fontSize: 31, color: '#38241f' },
  common: { padding: 12, borderRadius: 14, gap: 4, backgroundColor: '#f6e9e1' },
});
