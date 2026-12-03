import CompatibilityQuestions from './CompatibilityQuestions';
import { compatibilityAnswers } from './shared/compatibility.mjs';
import { PromptEditor } from './ProfilePrompts';
import { publicProfilePrompts } from './shared/profile-prompts.mjs';
import MembershipScreen from './MembershipScreen';
import DiscoveryScreen from './DiscoveryScreen';
import MemberProfile from './MemberProfile';
import PhotoVerification from './PhotoVerification';
import ProfileBadges from './ProfileBadges';
import AccountSafety from './AccountSafety';
import SafetySupport from './SafetySupport';
import ModerationScreen from './ModerationScreen';
import RilvaAssistant, { ProfileBioHelp } from './RilvaAssistant';
import MatchIntro from './MatchIntro';
import RilvaLoading from './RilvaLoading';
import { useScreenLayout } from './ScreenLayout';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Keyboard,
  Linking,
  BackHandler,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaProvider, SafeAreaView, initialWindowMetrics } from 'react-native-safe-area-context';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { StatusBar as ExpoStatusBar } from 'expo-status-bar';
import { getApp, getApps, initializeApp } from 'firebase/app';
import {
  EmailAuthProvider,
  reauthenticateWithCredential,
  createUserWithEmailAndPassword,
  getAuth,
  getReactNativePersistence,
  initializeAuth,
  onAuthStateChanged,
  reload,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signOut,
  updateProfile,
} from 'firebase/auth';
import {
  doc,
  getFirestore,
  serverTimestamp,
  setDoc,
} from 'firebase/firestore';
import { backendOrigin, firebaseConfig } from './firebase-config';
import { GENDER_OPTIONS, NOTICE_VERSION, normalizeProfile, validateProfile } from './shared/dating-profile.mjs';
import ChatScreen from './ChatScreen';
import SafetyActions from './SafetyActions';
import PhotoManager from './PhotoProfiles';
import NotificationSettings from './NotificationSettings';
import { disconnectNotificationSession } from './notifications';

const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
let auth;
try {
  auth = initializeAuth(app, {
    persistence: getReactNativePersistence(AsyncStorage),
  });
} catch {
  auth = getAuth(app);
}
const databaseId = process.env.EXPO_PUBLIC_FIREBASE_DATABASE_ID || '(default)';
const db = databaseId === '(default)' ? getFirestore(app) : getFirestore(app, databaseId);
const DATING_API_ENDPOINT = `${backendOrigin}/.netlify/functions/rilva-api`;
const getPhotoToken = async (uid, refresh = false) => {
  if (auth.currentUser?.uid !== uid) throw new Error('This account session changed. Please sign in again.');
  return auth.currentUser.getIdToken(refresh);
};
const callFeature = async (name, data = {}) => {
  const token = await auth.currentUser?.getIdToken();
  if (!token) throw new Error('Please sign in again to use Rilva.');
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 20000);
  try {
  const response = await fetch(action === 'sendVoiceMessage' ? DATING_API_ENDPOINT.replace('rilva-api', 'rilva-voice') : DATING_API_ENDPOINT, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: JSON.stringify({ action: name, data }),
    signal: controller.signal,
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok || !payload?.data) throw Object.assign(new Error(payload?.error?.message || 'Rilva could not complete that request. Try again shortly.'), { status: response.status });
  return { data: payload.data };
  } catch (error) {
    if (error.name === 'AbortError') throw new Error('The connection is taking too long. Your changes are still here; try again.');
    if (error instanceof TypeError) throw new Error('Could not connect. Check your internet connection and try again.');
    throw error;
  } finally { clearTimeout(timeout); }
};

const COLORS = {
  paper: '#fbf7f2',
  cream: '#f8eee2',
  ink: '#34251f',
  muted: '#796b63',
  coral: '#e4483d',
  line: '#eadbd0',
  white: '#fffdfa',
  plum: '#472c42',
  error: '#a53e38',
};

const DAILY_SPARKS = [
  'What small thing made today feel a little more like yours?',
  'What kind of conversation helps you feel at ease with someone?',
  'What is a simple pleasure you never get tired of?',
  'What would your ideal unhurried Sunday look like?',
  'What is something you have changed your mind about recently?',
  'Which place always makes you feel more like yourself?',
  'What is a green flag you notice in everyday moments?',
];
const DATE_MOODS = [
  { id: 'slow-coffee', label: 'Slow coffee', detail: 'Easy conversation, no rush' },
  { id: 'little-adventure', label: 'Little adventure', detail: 'A new place or small plan' },
  { id: 'ready-to-meet', label: 'Ready to meet', detail: 'Open to making a plan soon' },
  { id: 'taking-my-time', label: 'Taking my time', detail: 'Happy to get to know someone first' },
];
const DOCK = [['discover', 'Discover', '◇'], ['matches', 'Matches', '♡'], ['chats', 'Chats', '◌'], ['me', 'Me', '☻']];
const SCREEN_TITLES = { discover: 'Discover', search: 'Search', matches: 'Your matches', me: 'My profile', setup: 'Set up your profile', assistant: 'Rilva AI', edit: 'Edit profile', membership: 'Membership', verification: 'Verification Center', settings: 'Settings & safety', safety: 'Safety & support', notifications: 'Notifications', preview: 'Profile preview', daily: 'Daily Spark', wingman: 'Wingman', learning: 'Date reflections', nearby: 'Nearby activity' };
const EMPTY_FEED = { owner: null, cards: [], status: 'idle', index: 0, updatedAt: null, error: '', nextCursor: null };
const DISCOVERY_FRESH_MS = 30000;
const DISCOVERY_REUSE_MS = 120000;

function replaceIntroductions(feed, cards) {
  const currentUid = feed.cards[feed.index]?.uid;
  const position = cards.findIndex(card => card.uid === currentUid);
  return { ...feed, cards, index: position >= 0 ? position : Math.min(feed.index, Math.max(0, cards.length - 1)) };
}
const SETUP_STEPS = ['About you', 'Photos', 'Preferences', 'Preview'];
const tabFor = (screen, from) => screen === 'person' ? (from === 'matches' ? 'matches' : 'discover') : screen === 'search' ? 'discover' : DOCK.some(([id]) => id === screen) ? screen : 'me';
const parentFor = (screen, from) => screen === 'person' ? from || 'discover' : ['safety', 'notifications'].includes(screen) ? 'settings' : tabFor(screen);
const AI_ENDPOINT = `${backendOrigin}/.netlify/functions/rilva-ai`;

function localDateKey(date = new Date()) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function sparkForToday(date = new Date()) {
  const dayNumber = Math.floor(new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime() / 86400000);
  return DAILY_SPARKS[((dayNumber % DAILY_SPARKS.length) + DAILY_SPARKS.length) % DAILY_SPARKS.length];
}

function messageForAuthError(error) {
  const messages = {
    'auth/email-already-in-use': 'An account already uses that email. Try signing in instead.',
    'auth/invalid-credential': 'That email and password combination did not match.',
    'auth/invalid-email': 'Enter a valid email address.',
    'auth/too-many-requests': 'Too many attempts. Please wait a little before trying again.',
    'auth/weak-password': 'Choose a stronger password with at least 10 characters.',
    'auth/network-request-failed': 'Could not reach Firebase. Check your connection and try again.',
    'auth/user-not-found': 'We couldn’t find an account with that email.',
  };
  return messages[error?.code] || 'We couldn’t complete that request. Please try again.';
}

async function saveProfile(user, displayName = user.displayName || '') {
  await setDoc(doc(db, 'users', user.uid), {
    displayName,
    email: user.email,
    updatedAt: serverTimestamp(),
  }, { merge: true });
}

function Brand({ onAssistant, compact }) {
  return (
    <View style={styles.brandRow}>
      <Text accessible={false} allowFontScaling={false} style={styles.brandHeart}>♥</Text>
      <Text style={styles.brandName}>rilva</Text>
      {onAssistant ? <TouchableOpacity accessibilityRole="button" accessibilityLabel="Open Rilva AI" style={styles.brandAssistant} onPress={onAssistant}>
        <Text style={styles.brandAssistantText}>✦ Rilva AI</Text>
      </TouchableOpacity> : !compact && <Text style={styles.brandTagline}>MEET WITH INTENTION</Text>}
    </View>
  );
}

function TextField({ label, value, onChangeText, placeholder, secureTextEntry, keyboardType, autoComplete, autoCapitalize = 'none' }) {
  return (
    <View style={styles.field}>
      <Text style={styles.label}>{label}</Text>
      <TextInput
        style={styles.input}
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor="#9a8b82"
        secureTextEntry={secureTextEntry}
        keyboardType={keyboardType}
        autoComplete={autoComplete}
        autoCapitalize={autoCapitalize}
        autoCorrect={false}
        textContentType={secureTextEntry ? 'password' : keyboardType === 'email-address' ? 'emailAddress' : 'none'}
      />
    </View>
  );
}

export default function App() {
  return <SafeAreaProvider initialMetrics={initialWindowMetrics}><RilvaApp /></SafeAreaProvider>;
}

function RilvaApp() {
  const { compact, wrapDock, gutter } = useScreenLayout();
  const [keyboardVisible, setKeyboardVisible] = useState(() => Keyboard.isVisible());
  useEffect(() => {
    const show = Keyboard.addListener('keyboardDidShow', () => setKeyboardVisible(true));
    const hide = Keyboard.addListener('keyboardDidHide', () => setKeyboardVisible(false));
    return () => { show.remove(); hide.remove(); };
  }, []);
  const [moderator, setModerator] = useState(false);
  const [moderationOpen, setModerationOpen] = useState(false);
  const [screen, setScreen] = useState('discover');
  const [setupStep, setSetupStep] = useState(0);
  const [setupPhotos, setSetupPhotos] = useState(undefined);
  const [setupPhotoBusy, setSetupPhotoBusy] = useState(false);
  const [assistantFrom, setAssistantFrom] = useState('discover');
  const [query, setQuery] = useState('');
  const [searchIntention, setSearchIntention] = useState('');
  const [profileDetail, setProfileDetail] = useState(null);
  const [initialThread, setInitialThread] = useState(null);
  const [newMatch, setNewMatch] = useState(null);
  const [pendingReaction, setPendingReaction] = useState(null);
  const signalBusy = !!pendingReaction;
  const signalingUid = pendingReaction?.liked ? pendingReaction.targetUid : null;
  const [discoveryFeed, setDiscoveryFeed] = useState(EMPTY_FEED);
  const [matchesStatus, setMatchesStatus] = useState('idle');
  const [savedProfile, setSavedProfile] = useState(null);
  const feedRequest = useRef(null);
  const browseOffset = useRef({ discover: 0, search: 0 });
  const scrollRestore = useRef(null);
  const matchesRequest = useRef(0);
  const navigationRevision = useRef(0);
  const signalRequest = useRef(null);
  function navigate(next, thread = null) {
    navigationRevision.current++;
    if (next !== screen) scrollRestore.current = { screen: next, y: browseOffset.current[next] || 0 };
    setScreen(next); setInitialThread(thread); setFeatureMessage(''); setFeatureConsent(false);
    if (next !== 'person') setProfileDetail(null);
    if (next !== 'match') setNewMatch(null);
    if (next !== 'safety') setModerationOpen(false);
  }

  const [user, setUser] = useState(undefined);
  async function signOutSafely() {
    try { if (user?.uid) await disconnectNotificationSession(callFeature, user.uid); await signOut(auth); }
    catch (error) { if ([401,403].includes(error.status)) { await signOut(auth); return; } Alert.alert('Could not sign out yet', 'Rilva needs to disconnect this device’s notification token first. Check your connection and try again.'); }
  }
  const [mode, setMode] = useState('login');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [profileWarning, setProfileWarning] = useState('');
  const [dailyAnswer, setDailyAnswer] = useState('');
  const [savedDailyAnswer, setSavedDailyAnswer] = useState('');
  const [dateMood, setDateMood] = useState('');
  const [ritualMessage, setRitualMessage] = useState('');
  const [ritualBusy, setRitualBusy] = useState(false);
  const [loadedRitualKey, setLoadedRitualKey] = useState(null);

  const [featureMessage, setFeatureMessage] = useState('');
  const [featureBusy, setFeatureBusy] = useState(false);
  const [featureConsent, setFeatureConsent] = useState(false);
  const [matchIntent, setMatchIntent] = useState('Meaningful');
  const [matchPace, setMatchPace] = useState('A little of both');
  const [matchInterests, setMatchInterests] = useState('');
  const [chemistryProfile, setChemistryProfile] = useState('');
  const [chemistryMatch, setChemistryMatch] = useState('');
  const [chemistryResult, setChemistryResult] = useState('');
  const [wingmanContext, setWingmanContext] = useState('');
  const [wingmanReply, setWingmanReply] = useState('');
  const [wingmanVibe, setWingmanVibe] = useState('Natural');
  const [dateReflection, setDateReflection] = useState('');
  const [dateTakeaway, setDateTakeaway] = useState('');
  const [dateRating, setDateRating] = useState(3);
  const [datePaceFit, setDatePaceFit] = useState('');
  const [learningInsight, setLearningInsight] = useState('');
  const [reflectionHistory, setReflectionHistory] = useState([]);
  const [learningOwner, setLearningOwner] = useState(null);
  const [learningLoadError, setLearningLoadError] = useState('');
  const [learningReload, setLearningReload] = useState(0);
  const [nearbyEnabled, setNearbyEnabled] = useState(false);
  const [profileConsent, setProfileConsent] = useState(false);
  const [signupConsent, setSignupConsent] = useState(false);
  const [profileAge, setProfileAge] = useState('');
  const [ownBadges, setOwnBadges] = useState(null);
  const setPhotoVerified = useCallback(photoVerified => {
    if (auth.currentUser?.uid !== user?.uid) return;
    setOwnBadges(value => ({ ...value, photoVerified }));
  }, [user?.uid]);
  const [profileName, setProfileName] = useState('');
  const [profileGender, setProfileGender] = useState('');
  const [profileLookingFor, setProfileLookingFor] = useState('');
  const [profileMinAge, setProfileMinAge] = useState('18');
  const [profileMaxAge, setProfileMaxAge] = useState('40');
  const [profileCity, setProfileCity] = useState('');
  const [profileBio, setProfileBio] = useState('');
  const [profilePrompts, setProfilePrompts] = useState([]);
  const [connectionPreferences, setConnectionPreferences] = useState({});
  const [profilePublished, setProfilePublished] = useState(false);
  const [profileLoading, setProfileLoading] = useState(true);
  const [profileLoadError, setProfileLoadError] = useState('');
  const [profileStatus, setProfileStatus] = useState('');
  const [profileReload, setProfileReload] = useState(0);
  const profileSaveLock = useRef(false);
  const homeScroll = useRef(null);

  const { cards: matchCards, status: feedStatus, index: introductionIndex, error: feedError } =
    discoveryFeed.owner === user?.uid ? discoveryFeed : EMPTY_FEED;
  const [myMatches, setMyMatches] = useState([]);
  const [nearbyPulse, setNearbyPulse] = useState(null);
  const [reflectionId, setReflectionId] = useState('');
  const todayKey = localDateKey();
  const dailyPrompt = sparkForToday();
  const ritualKey = user?.uid ? `rilva:daily:${user.uid}:${todayKey}` : null;

  useEffect(() => onAuthStateChanged(auth, setUser), []);

  function restoreScroll() {
    const restore = scrollRestore.current;
    if (restore?.screen !== screen || !homeScroll.current) return;
    homeScroll.current.scrollTo({ y: restore.y, animated: false });
    scrollRestore.current = null;
  }

  useEffect(() => {
    const frame = requestAnimationFrame(restoreScroll);
    return () => cancelAnimationFrame(frame);
  }, [screen, user?.uid]);

  useEffect(() => {
    if (screen !== 'daily' || !user?.emailVerified || !ritualKey || loadedRitualKey === ritualKey) return;
    let active = true;
    async function loadRitual() {
      setRitualMessage('');
      setSavedDailyAnswer('');
      setDailyAnswer('');
      setDateMood('');
      try {
        const raw = await AsyncStorage.getItem(ritualKey);
        const saved = raw ? JSON.parse(raw) : {};
        if (active) {
          setSavedDailyAnswer(typeof saved.answer === 'string' ? saved.answer : '');
          setDailyAnswer(typeof saved.answer === 'string' ? saved.answer : '');
          setDateMood(typeof saved.mood === 'string' ? saved.mood : '');
        }
      } catch {
        if (active) setRitualMessage('Your daily ritual could not load. You can still enjoy today’s prompt.');
      } finally {
        if (active) setLoadedRitualKey(ritualKey);
      }
    }
    void loadRitual();
    return () => { active = false; };
  }, [screen, user?.emailVerified, ritualKey, loadedRitualKey]);

  useEffect(() => {
    let active = true;
    async function loadFeatures() {
      if (!user?.emailVerified) return;
      setModerator(false); setModerationOpen(false);
      setProfileLoading(true);
      setProfileLoadError('');
      setProfileStatus('');
      resetDiscoveryFeed(user.uid);
      setMyMatches([]);
      setProfilePublished(false);
      try {
        const profileResponse = await callFeature('getMyDatingProfile');
        if (!active) return;
        const profile = profileResponse.data.profile || {};
        setModerator(profileResponse.data.moderationAccess === true);
        setProfileConsent(profile.adultAttested === true && profile.noticeVersion === NOTICE_VERSION);
        setSavedProfile(profileResponse.data.profile); setOwnBadges(profile.badges);
        setProfileName(profile.name || user.displayName || '');
        setProfileAge(profile.age ? String(profile.age) : ''); setProfileGender(profile.gender || '');
        setProfileLookingFor((profile.lookingFor || []).join(', ')); setProfileMinAge(profile.minAge ? String(profile.minAge) : '18');
        setProfileMaxAge(profile.maxAge ? String(profile.maxAge) : '40'); setProfileCity(profile.city || '');
        setConnectionPreferences(compatibilityAnswers(profile.compatibility));
        setProfileBio(profile.bio || ''); setProfilePrompts(publicProfilePrompts(profile.prompts).map(({ id, answer }) => ({ id, answer }))); setProfilePublished(profile.discoveryEnabled === true);
        setMatchIntent(profile.intention || 'Meaningful'); setMatchPace(profile.pace || 'A little of both'); setMatchInterests((profile.interests || []).join(', '));
        setNearbyEnabled(profile.nearbyEnabled === true);
        if (!profileResponse.data.profile) setScreen(current => current === 'discover' ? 'setup' : current);
      } catch (error) { if (active) setProfileLoadError(error.message || 'Your profile could not load. Please try again.'); }
      finally { if (active) setProfileLoading(false); }
    }
    void loadFeatures();
    return () => { active = false; };
  }, [user?.uid, user?.emailVerified, profileReload]);

  useEffect(() => {
    browseOffset.current = { discover: 0, search: 0 };
    setQuery(''); setSearchIntention('');
    resetDiscoveryFeed(user?.uid);
    navigate('discover'); setSavedProfile(null); setProfilePrompts([]); setConnectionPreferences({}); setMatchesStatus('idle');
    scrollRestore.current = { screen: 'discover', y: 0 };
    signalRequest.current = null; setPendingReaction(null);
    setSetupStep(0); setSetupPhotos(undefined); setSetupPhotoBusy(false); setAssistantFrom('discover');
    setLoadedRitualKey(null); setLearningOwner(null); setLearningLoadError('');
    setReflectionHistory([]); setLearningInsight(''); setReflectionId(''); setDateReflection(''); setDateTakeaway('');
    setDateRating(3); setDatePaceFit(''); setNearbyPulse(null);
    return () => { feedRequest.current = null; matchesRequest.current++; };
  }, [user?.uid]);

  useEffect(() => {
    if (screen !== 'learning' || !user?.emailVerified || learningOwner === user.uid) return;
    const uid = user.uid;
    let active = true;
    setLearningLoadError('');
    void Promise.allSettled([callFeature('listDateReflections'), callFeature('getLearningInsights')]).then(([history, insight]) => {
      if (!active || auth.currentUser?.uid !== uid) return;
      if (history.status === 'rejected') {
        setLearningLoadError(history.reason?.message || 'Could not load your reflections.');
        return;
      }
      const reflections = history.value.data.reflections || [];
      const reflection = reflections[0] || {};
      setReflectionHistory(reflections);
      setDateReflection(reflection.reflection || ''); setDateTakeaway(reflection.takeaway || ''); setReflectionId(reflection.id || '');
      setDateRating(reflection.rating || 3); setDatePaceFit(reflection.paceFit || '');
      setLearningInsight(insight.status === 'fulfilled' ? insight.value.data.insight || '' : '');
      setLearningOwner(uid);
    });
    return () => { active = false; };
  }, [screen, user?.uid, user?.emailVerified, learningOwner, learningReload]);

  const browsing = screen === 'discover' || screen === 'search' || (screen === 'person' && profileDetail?.from !== 'matches');
  const viewingMatches = screen === 'matches' || (screen === 'person' && profileDetail?.from === 'matches');
  useEffect(() => {
    if (user?.emailVerified && browsing && profilePublished && !profileLoading) void loadMatchCandidates();
  }, [user?.uid, user?.emailVerified, browsing, profilePublished, profileLoading]);
  useEffect(() => {
    if (viewingMatches && user?.emailVerified) void loadMyMatches();
    return () => { matchesRequest.current++; };
  }, [viewingMatches, user?.uid, user?.emailVerified]);
  useEffect(() => {
    if (!user?.emailVerified || screen === 'discover' || screen === 'chats') return;
    const listener = BackHandler.addEventListener('hardwareBackPress', () => {
      if (screen === 'setup') {
        if (!setupPhotoBusy && !profileSaveLock.current) {
          if (setupStep > 0) jumpSetupStep(setupStep - 1);
          else navigate('discover');
        }
        return true;
      }
      const parent = screen === 'match' ? newMatch?.returnTo || 'discover' : screen === 'assistant' ? assistantFrom : parentFor(screen, profileDetail?.from);
      navigate(parent === screen ? 'discover' : parent); return true;
    });
    return () => listener.remove();
  }, [screen, user?.emailVerified, profileDetail?.from, assistantFrom, setupStep, setupPhotoBusy, newMatch?.returnTo]);

  async function askRilvaAI(prompt) {
    const current = auth.currentUser;
    if (!current || current.uid !== user?.uid) throw new Error('Please sign in again to use Rilva AI.');
    const token = await current.getIdToken();
    if (!token) throw new Error('Please sign in again to use Rilva AI.');
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 28000);
    try {
      const response = await fetch(AI_ENDPOINT, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
        body: JSON.stringify({ messages: Array.isArray(prompt) ? prompt : [{ role: 'user', content: prompt }] }),
        signal: controller.signal,
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok || !payload?.text) throw new Error(payload?.text || 'Rilva AI is unavailable right now.');
      return payload.text;
    } catch (error) {
      if (error.name === 'AbortError') throw new Error('Rilva AI took too long to reply. Try again shortly.');
      if (error instanceof TypeError) throw new Error('Could not connect to Rilva AI. Check your connection and try again.');
      throw error;
    } finally { clearTimeout(timeout); }
  }

  function profileDraft() {
    return normalizeProfile({
      adultAttested: profileConsent, noticeVersion: profileConsent ? NOTICE_VERSION : '',
      name: profileName, age: Number(profileAge), gender: profileGender,
      lookingFor: profileLookingFor.split(',').map(value => value.trim()).filter(Boolean),
      minAge: Number(profileMinAge), maxAge: Number(profileMaxAge), city: profileCity, bio: profileBio, prompts: profilePrompts, compatibility: connectionPreferences,
      intention: matchIntent, pace: matchPace,
      interests: matchInterests.split(',').map(value => value.trim()).filter(Boolean), discoveryEnabled: true,
    });
  }

  function jumpSetupStep(step) {
    Keyboard.dismiss();
    setSetupStep(step); setProfileStatus('');
    homeScroll.current?.scrollTo({ y: 0, animated: false });
  }

  function continueSetup() {
    if (setupPhotoBusy) return;
    const validation = setupStep === 1 ? '' : validateProfile(profileDraft(), { basicsOnly: setupStep === 0 });
    if (validation) { setProfileStatus(validation); return; }
    jumpSetupStep(setupStep + 1);
  }

  async function saveMatchPreferences() {
    if (profileSaveLock.current || profileLoading || profileLoadError || setupPhotoBusy || auth.currentUser?.uid !== user?.uid) return;
    const uid = user.uid;
    const payload = profileDraft();
    const validation = validateProfile(payload);
    if (validation) { setProfileStatus(validation); return; }
    profileSaveLock.current = true;
    setProfileStatus('');
    setFeatureBusy(true); setFeatureMessage('');
    try {
      const result = await callFeature('saveDatingProfile', payload);
      if (auth.currentUser?.uid !== uid) return;
      resetDiscoveryFeed(uid);
      setProfilePublished(result.data.discoverable);
      setSavedProfile({ ...payload, badges: ownBadges }); navigate('discover');
      setSetupStep(0); setSetupPhotos(undefined);
    } catch (error) { if (auth.currentUser?.uid === uid) setProfileStatus(error.message || 'Could not save your profile.'); }
    finally { profileSaveLock.current = false; setFeatureBusy(false); }
  }

  function resetDiscoveryFeed(uid) {
    feedRequest.current = null;
    setDiscoveryFeed({ ...EMPTY_FEED, owner: uid });
  }

  function removeIntroduction(uid) {
    feedRequest.current?.removed.add(uid);
    setDiscoveryFeed(feed => replaceIntroductions(feed, feed.cards.filter(card => card.uid !== uid)));
  }

  async function loadMatchCandidates(force = false, more = false) {
    const uid = user?.uid;
    if (!uid || auth.currentUser?.uid !== uid || !profilePublished || feedRequest.current) return;
    const feed = discoveryFeed.owner === uid ? discoveryFeed : EMPTY_FEED;
    const age = feed.updatedAt === null ? Infinity : Date.now() - feed.updatedAt;
    if (!force && !more && feed.status === 'ready' && age < DISCOVERY_FRESH_MS) return;
    const canReuse = more || age < DISCOVERY_REUSE_MS;
    const request = { removed: new Set() };
    feedRequest.current = request;
    setDiscoveryFeed(current => canReuse
      ? { ...current, status: 'refreshing', error: '' }
      : { ...EMPTY_FEED, owner: uid, status: 'loading' });
    try {
      const response = await callFeature('findMatches', more && feed.nextCursor ? { cursor: feed.nextCursor } : {});
      if (request !== feedRequest.current || auth.currentUser?.uid !== uid) return;
      const cards = (response.data.profiles || []).filter(card => !request.removed.has(card.uid));
      setDiscoveryFeed(current => ({
        ...replaceIntroductions(canReuse ? current : feed, more ? [...current.cards, ...cards.filter(card => !current.cards.some(existing => existing.uid === card.uid))] : cards), owner: uid,
        nextCursor: response.data.nextCursor || null,
        updatedAt: Date.now(), status: 'ready', error: '',
      }));
    } catch (error) {
      if (request !== feedRequest.current || auth.currentUser?.uid !== uid) return;
      const denied = [401, 403, 412].includes(error.status);
      const message = error.message || 'Could not load profiles.';
      setDiscoveryFeed(current => canReuse && !denied && Date.now() - current.updatedAt < DISCOVERY_REUSE_MS
        ? { ...current, status: 'stale', error: message }
        : { ...EMPTY_FEED, owner: uid, status: 'error', error: message });
    } finally { if (feedRequest.current === request) feedRequest.current = null; }
  }

  async function loadMyMatches() {
    const request = ++matchesRequest.current;
    setMatchesStatus('loading'); setFeatureMessage('');
    try {
      const response = await callFeature('listMyMatches');
      if (request !== matchesRequest.current) return;
      setMyMatches(response.data.matches || []); setMatchesStatus('ready');
    } catch (error) {
      if (request !== matchesRequest.current) return;
      setMyMatches([]); setMatchesStatus('error'); setFeatureMessage(error.message || 'Could not load matches.');
    }
  }

  async function analyzeChemistry(matchId) {
    setFeatureBusy(true); setFeatureMessage(''); setChemistryResult('');
    try {
      const response = await callFeature('getMatchChemistry', { matchId });
      setChemistryResult(`${response.data.level} profile signals\n\n${response.data.signals.map(item => `${item.label}: ${item.detail}`).join('\n')}\n\nConversation starters\n${response.data.prompts.map(item => `• ${item}`).join('\n')}\n\n${response.data.note}`);
      setFeatureMessage('Calculated from both matched profiles.');
    } catch (error) { setFeatureMessage(error.message || 'Could not calculate chemistry.'); }
    finally { setFeatureBusy(false); }
  }

  async function respondToProfile(targetUid, liked, prompt) {
    const uid = user?.uid;
    if (!uid || auth.currentUser?.uid !== uid || signalRequest.current) return;
    const request = {};
    signalRequest.current = request;
    const startedAt = navigationRevision.current;
    const returnTo = screen === 'person' ? profileDetail?.from || 'discover' : screen;
    const card = matchCards.find(item => item.uid === targetUid);
    setPendingReaction({ targetUid, liked }); setFeatureMessage('');
    try {
      const { data } = await callFeature(liked ? 'sendDatingLike' : 'recordDatingPass', { targetUid, ...(prompt ? { promptId: prompt.id, promptAnswer: prompt.answer } : {}) });
      if (signalRequest.current !== request || auth.currentUser?.uid !== uid) return;
      removeIntroduction(targetUid);
      if (navigationRevision.current !== startedAt) return;
      if (liked && data.matched && typeof data.matchId === 'string' && /^[a-f0-9]{40}$/.test(data.matchId)) {
        const shared = Array.isArray(card?.sharedInterests) ? card.sharedInterests : [];
        const interests = Array.isArray(savedProfile?.interests) ? savedProfile.interests : [];
        const sharedInterest = interests.find(interest => typeof interest === 'string' && shared.some(value =>
          typeof value === 'string' && interest.toLocaleLowerCase('en-IN') === value.toLocaleLowerCase('en-IN')));
        const person = { uid: targetUid, name: card?.name, photos: card?.photos };
        setNewMatch({ matchId: data.matchId, person, sharedInterest, returnTo, promptSignals: data.promptSignals || [] });
        navigate('match');
      } else if (liked && data.matched) {
        navigate('matches');
      } else {
        if (screen === 'person') navigate(returnTo);
        if (liked) setFeatureMessage('Signal sent. If they send one too, you’ll both be matched.');
      }
    } catch (error) {
      if (signalRequest.current === request && auth.currentUser?.uid === uid && navigationRevision.current === startedAt) {
        setFeatureMessage(error.message || (liked ? 'Could not send your Signal.' : 'Could not pass on this profile.'));
      }
    } finally {
      if (signalRequest.current === request) {
        signalRequest.current = null;
        setPendingReaction(null);
      }
    }
  }

  function signalAboutAnswer(targetUid, prompt) {
    Alert.alert('Send a Signal about this answer?', `${prompt.question}\n\n“${prompt.answer}”\n\nIf you match, this answer will appear in your shared conversation.`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Send Signal', onPress: () => respondToProfile(targetUid, true, prompt) },
    ]);
  }

  async function draftWingman() {
    if (!featureConsent) return setFeatureMessage('Choose the consent box before sending message context to Rilva AI.');
    if (!wingmanContext.trim()) return setFeatureMessage('Paste the message or context you want help replying to.');
    setFeatureBusy(true); setFeatureMessage(''); setWingmanReply('');
    try {
      const result = await askRilvaAI(`You are Rilva Wingman. Help the user draft one short, respectful dating-app reply in a ${wingmanVibe.toLowerCase()} vibe, based only on the context they provide. Keep their agency: offer a draft they can edit, never send it, don't manipulate or pressure the other person, and don't invent facts. Context: ${wingmanContext.trim()}`);
      setWingmanReply(result); setFeatureMessage('Draft only — review and edit it yourself before sending.');
    } catch (error) { setFeatureMessage(error.name === 'AbortError' ? 'That took too long. Try again.' : error.message); }
    finally { setFeatureBusy(false); }
  }

  async function saveLearningReflection() {
    setFeatureBusy(true); setFeatureMessage('');
    try {
      const response = await callFeature('saveDateReflection', { id: reflectionId || undefined, reflection: dateReflection.trim(), takeaway: dateTakeaway.trim(), rating: dateRating, paceFit: datePaceFit });
      setReflectionId(response.data.id);
      const [history, insight] = await Promise.all([callFeature('listDateReflections'), callFeature('getLearningInsights')]);
      setLearningInsight(insight.data.insight || '');
      setReflectionHistory(history.data.reflections || []);
      setFeatureMessage('Saved to your private Rilva account. Your patterns are calculated only from your own feedback.');
    } catch (error) { setFeatureMessage(error.message || 'Could not save your reflection.'); }
    finally { setFeatureBusy(false); }
  }

  async function setNearbyPreference(value) {
    setNearbyEnabled(value); setFeatureMessage('');
    try { await callFeature('setNearbyPreference', { enabled: value }); setFeatureMessage(value ? 'Nearby city activity is enabled. Your exact location is never shared.' : 'Nearby city activity is off.'); }
    catch (error) { setNearbyEnabled(!value); setFeatureMessage(error.message || 'Could not save this setting.'); }
  }

  async function setDiscoveryPreference(value) {
    const uid = user?.uid;
    setFeatureBusy(true); setFeatureMessage('');
    try {
      const response = await callFeature('setDiscoveryEnabled', { enabled: value });
      if (auth.currentUser?.uid !== uid) return;
      resetDiscoveryFeed(uid);
      setProfilePublished(response.data.enabled);
      setFeatureMessage(value ? 'Your dating profile is visible in discovery.' : 'Your dating profile is hidden from new discovery. Existing matches remain.');
    }
    catch (error) { setFeatureMessage(error.message || 'Could not update profile visibility.'); }
    finally { setFeatureBusy(false); }
  }

  async function refreshNearbyPulse() {
    setFeatureBusy(true); setFeatureMessage('');
    try { const response = await callFeature('getNearbyPulse'); setNearbyPulse(response.data); setFeatureMessage(response.data.note); }
    catch (error) { setFeatureMessage(error.message || 'Could not load nearby activity.'); }
    finally { setFeatureBusy(false); }
  }

  async function saveRitual(patch) {
    if (!user?.uid) return;
    setRitualBusy(true);
    setRitualMessage('');
    try {
      const raw = await AsyncStorage.getItem(`rilva:daily:${user.uid}:${todayKey}`);
      const current = raw ? JSON.parse(raw) : {};
      const next = { ...current, ...patch, prompt: dailyPrompt, date: todayKey };
      await AsyncStorage.setItem(`rilva:daily:${user.uid}:${todayKey}`, JSON.stringify(next));
      if (typeof next.answer === 'string') {
        setDailyAnswer(next.answer);
        setSavedDailyAnswer(next.answer);
      }
      if (typeof next.mood === 'string') setDateMood(next.mood);
      setRitualMessage('Saved on this device. Your answer and mood are private.');
    } catch {
      setRitualMessage('Could not save just now. Please try again.');
    } finally {
      setRitualBusy(false);
    }
  }

  async function clearDailyAnswer() {
    await saveRitual({ answer: '' });
    setSavedDailyAnswer('');
    setDailyAnswer('');
    setRitualMessage('Your private answer was cleared from this device.');
  }

  async function submitLogin() {
    setMessage('');
    setBusy(true);
    try {
      await signInWithEmailAndPassword(auth, email.trim(), password);
    } catch (error) {
      setMessage(messageForAuthError(error));
    } finally {
      setBusy(false);
    }
  }

  async function submitSignup() {
    setMessage('');
    if (!signupConsent) return setMessage('Confirm you are 18 or older and accept the community rules.');
    if (!name.trim()) return setMessage('Add your name to create your account.');
    if (password.length < 10) return setMessage('Choose a password with at least 10 characters.');
    if (password !== confirmPassword) return setMessage('Those passwords don’t match yet.');

    setBusy(true);
    try {
      const credential = await createUserWithEmailAndPassword(auth, email.trim(), password);
      await updateProfile(credential.user, { displayName: name.trim() });
      await sendEmailVerification(credential.user);
      setMessage('We sent a verification link to your email. Verify it, return here, then tap “I’ve verified my email.”');
    } catch (error) {
      setMessage(messageForAuthError(error));
    } finally {
      setBusy(false);
    }
  }

  async function submitPasswordReset() {
    setMessage('');
    if (!email.trim()) return setMessage('Enter your email address first.');
    setBusy(true);
    try {
      await sendPasswordResetEmail(auth, email.trim());
      setMessage('If an account exists for that email, a password reset link is on its way.');
    } catch (error) {
      setMessage(messageForAuthError(error));
    } finally {
      setBusy(false);
    }
  }

  async function finishVerification() {
    const currentUser = auth.currentUser;
    if (!currentUser) {
      setMessage('Your sign-in session ended. Sign in with the account you verified.');
      return;
    }
    setBusy(true);
    setMessage('');
    let timeoutId;
    try {
      await Promise.race([
        reload(currentUser),
        new Promise((_, reject) => {
          timeoutId = setTimeout(() => reject(new Error('verification-check-timeout')), 15000);
        }),
      ]);
      const refreshedUser = auth.currentUser || currentUser;
      if (!refreshedUser.emailVerified) {
        setMessage('Your email is not verified yet. Open the email link, return here, and try again.');
        return;
      }
      // Refresh the JWT as well as the in-memory User. Callable functions check
      // the email_verified token claim, which can remain stale after the link is used.
      await refreshedUser.getIdToken(true);
      // Use a fresh UI snapshot: Firebase may mutate and reuse the same User object
      // during reload, which React can treat as an unchanged state value.
      setUser({
        uid: refreshedUser.uid,
        email: refreshedUser.email,
        emailVerified: true,
        displayName: refreshedUser.displayName,
      });
    } catch (error) {
      setMessage(error?.message === 'verification-check-timeout'
        ? 'Checking verification took too long. Check your connection and try again.'
        : messageForAuthError(error));
    } finally {
      clearTimeout(timeoutId);
      setBusy(false);
    }
  }

  async function resendVerification() {
    if (!auth.currentUser) {
      setMessage('Please sign in again to request a verification email.');
      return;
    }
    setBusy(true);
    setMessage('');
    try {
      await sendEmailVerification(auth.currentUser);
      setMessage('A fresh verification link is on its way.');
    } catch (error) {
      setMessage(messageForAuthError(error));
    } finally {
      setBusy(false);
    }
  }

  async function openAppForVerifiedUser() {
    if (!user || !user.emailVerified) return;
    setMessage('');
    setBusy(true);
    try {
      await saveProfile(user);
      setProfileWarning('');
    } catch (error) {
      console.error('Profile write to Firestore failed.', error);
      setProfileWarning('Your account is signed in, but profile storage is not ready. Firestore may need billing/database setup.');
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    if (user?.emailVerified) openAppForVerifiedUser();
  }, [user?.uid, user?.emailVerified]);

  if (user === undefined) {
    return (
      <SafeAreaView style={styles.loading}>
        <ExpoStatusBar style="dark" />
        <RilvaLoading label="Opening Rilva…" />
      </SafeAreaView>
    );
  }

  if (user?.emailVerified) {
    const link = (label, destination) => <TouchableOpacity key={destination} accessibilityRole="button" style={styles.secondaryButton} onPress={() => navigate(destination)}><Text style={styles.secondaryButtonText}>{label}</Text></TouchableOpacity>;
    const guided = screen === 'setup';
    const showingMatch = screen === 'match' && !!newMatch;
    const setupBusy = featureBusy || setupPhotoBusy;
    const parent = screen === 'assistant' ? assistantFrom : parentFor(screen, profileDetail?.from);
    const openAssistant = ['discover', 'matches', 'me'].includes(screen) ? () => { setAssistantFrom(screen); navigate('assistant'); } : undefined;
    const selectedMatch = profileDetail?.from === 'matches' && myMatches.find(match => match.person.uid === profileDetail.uid);
    const selectedProfile = screen === 'person' && (selectedMatch?.person || (browsing && matchCards.find(card => card.uid === profileDetail?.uid)));
    const openProfile = uid => { setProfileDetail({ uid, from: screen }); navigate('person'); };
    const removeProfile = uid => {
      removeIntroduction(uid);
      setMyMatches(matches => matches.filter(match => match.person.uid !== uid));
      if (screen === 'person') navigate(parent);
    };
    const signalActions = uid => <>
      <View style={styles.vibeRow}>
        <TouchableOpacity accessibilityRole="button" disabled={featureBusy || signalBusy} style={styles.actionButton} onPress={() => respondToProfile(uid, false)}><Text style={styles.subtleLink}>Pass</Text></TouchableOpacity>
        <TouchableOpacity accessibilityRole="button" disabled={featureBusy || signalBusy} style={[styles.actionButton, styles.actionButtonPrimary]} onPress={() => respondToProfile(uid, true)}><Text style={styles.primaryButtonText}>Send a signal</Text></TouchableOpacity>
      </View>
      {signalingUid === uid && <RilvaLoading compact label="Sending your Signal…" />}
    </>;
    return (
      <SafeAreaView style={styles.safe}>
        <ExpoStatusBar style="dark" />
        <KeyboardAvoidingView style={styles.flex} behavior="padding">
        <View style={[styles.home, { paddingHorizontal: gutter }, compact && styles.homeCompact]}>
          {screen !== 'chats' && <Brand onAssistant={openAssistant} compact={compact} />}
          {screen === 'chats' && <ChatScreen initialThread={initialThread} askAI={askRilvaAI} key={user.uid} uid={user.uid}
            call={callFeature} getPhotoToken={getPhotoToken} onClose={() => navigate('discover')} compact={compact} keyboardVisible={keyboardVisible} />}
          <ScrollView ref={homeScroll} style={[styles.ritualScroll, compact && styles.ritualScrollCompact, screen === 'chats' && {display:'none'}]} contentContainerStyle={styles.ritualContent}
            keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" onContentSizeChange={restoreScroll}
            scrollEventThrottle={32} onScroll={screen === 'search' || screen === 'discover' ? event => {
              if (scrollRestore.current?.screen !== screen) browseOffset.current[screen] = Math.max(0, event.nativeEvent.contentOffset.y);
            } : undefined}>
            {!guided && !showingMatch && parent !== screen && link('‹ ' + SCREEN_TITLES[parent], parent)}
            {!guided && !showingMatch && <Text accessibilityRole="header" style={styles.featureTitle}>{SCREEN_TITLES[screen] || 'Profile'}</Text>}
            {profileWarning ? <Text style={styles.warning}>{profileWarning}</Text> : null}
            {showingMatch && <MatchIntro key={newMatch.matchId} person={newMatch.person} sharedInterest={newMatch.sharedInterest} promptSignals={newMatch.promptSignals}
              viewerUid={user.uid} viewerName={savedProfile?.name || user.displayName} getPhotoToken={getPhotoToken} askAI={askRilvaAI}
              onChat={draft => navigate('chats', { matchId: newMatch.matchId, person: { ...newMatch.person, name: newMatch.person.name || 'Your match' }, draft })}
              onLater={() => navigate(newMatch.returnTo)} />}
            {screen === 'daily' && (loadedRitualKey !== ritualKey ? <RilvaLoading label="Loading Daily Spark…" /> : <>
            <View style={styles.ritualCard}>
              <View style={styles.ritualCardHead}><Text style={styles.ritualIcon}>✧</Text><Text style={styles.ritualEyebrow}>TODAY’S DAILY SPARK</Text></View>
              <Text style={styles.sparkPrompt}>{dailyPrompt}</Text>
              <Text style={styles.ritualHelper}>Take a breath. A sentence is enough, and skipping is always okay.</Text>
              <TextInput
                style={styles.sparkInput}
                value={dailyAnswer}
                onChangeText={setDailyAnswer}
                placeholder="Write a little, just for you…"
                placeholderTextColor="#a39187"
                multiline
                maxLength={500}
                textAlignVertical="top"
                accessibilityLabel="Private Daily Spark answer"
              />
              <View style={styles.answerMeta}><Text style={styles.ritualFootnote}>Private on this device</Text><Text style={styles.ritualFootnote}>{dailyAnswer.length}/500</Text></View>
              <TouchableOpacity style={[styles.primaryButton, ritualBusy && styles.buttonDisabled]} onPress={() => saveRitual({ answer: dailyAnswer.trim() })} disabled={ritualBusy || !dailyAnswer.trim()} accessibilityRole="button">
                {ritualBusy ? <ActivityIndicator color={COLORS.white} /> : <><Text style={styles.primaryButtonText}>{savedDailyAnswer ? 'Save private reflection' : 'Save private reflection'}</Text><Text style={styles.arrow}>→</Text></>}
              </TouchableOpacity>
              {savedDailyAnswer ? <TouchableOpacity onPress={clearDailyAnswer} disabled={ritualBusy} style={styles.clearAnswer}><Text style={styles.subtleLink}>Clear my answer</Text></TouchableOpacity> : null}
            </View>

            <View style={styles.ritualCard}>
              <View style={styles.ritualCardHead}><Text style={styles.ritualIcon}>◌</Text><Text style={styles.ritualEyebrow}>YOUR DATE MOOD</Text></View>
              <Text style={styles.moodTitle}>What feels right this week?</Text>
              <Text style={styles.ritualHelper}>This stays private for now. It won’t change your matches yet.</Text>
              <View style={styles.moodOptions}>
                {DATE_MOODS.map(option => {
                  const selected = dateMood === option.id;
                  return (
                    <TouchableOpacity key={option.id} style={[styles.moodOption, selected && styles.moodOptionSelected]} onPress={() => saveRitual({ mood: option.id })} disabled={ritualBusy} accessibilityRole="button" accessibilityState={{ selected }}>
                      <View style={styles.moodCopy}><Text style={[styles.moodLabel, selected && styles.moodLabelSelected]}>{option.label}</Text><Text style={styles.moodDetail}>{option.detail}</Text></View>
                      <Text style={[styles.moodCheck, selected && styles.moodCheckSelected]}>{selected ? '✓' : '○'}</Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
              {dateMood ? <TouchableOpacity onPress={() => saveRitual({ mood: '' })} disabled={ritualBusy} style={styles.clearAnswer}><Text style={styles.subtleLink}>Clear this week’s mood</Text></TouchableOpacity> : null}
            </View>
            {ritualMessage ? <Text accessibilityLiveRegion="polite" style={styles.ritualMessage}>{ritualMessage}</Text> : null}

            </>)}
            {screen === 'me' && <>
              <MemberProfile key={`own-profile:${user.uid}`} profile={{ ...savedProfile, name: savedProfile?.name || user.displayName, uid: user.uid, badges: ownBadges }}
                viewerUid={user.uid} call={callFeature} getToken={getPhotoToken} />
              <Text style={styles.panelCopy}>{profilePublished ? 'Visible in discovery' : 'Hidden from discovery'}</Text>
              {link(savedProfile ? 'Edit profile & photos' : 'Create my profile', savedProfile ? 'edit' : 'setup')}
              {savedProfile && link('Preview my profile', 'preview')}
              {link('Verification Center', 'verification')}
              {link('Membership', 'membership')}{link('Settings & safety','settings')}{link('Daily Spark','daily')}{link('Wingman','wingman')}{link('Date reflections','learning')}{link('Nearby activity','nearby')}
            </>}
            {screen === 'membership' && <MembershipScreen tier={profileLoading || profileLoadError ? undefined : ownBadges?.tier || 'member'} />}
            {screen === 'verification' && <PhotoVerification key={`verification:${user.uid}`} uid={user.uid} call={callFeature}
              getToken={getPhotoToken} published={profilePublished} onResult={setPhotoVerified} />}
            {screen === 'preview' && savedProfile && <MemberProfile key={`profile-preview:${user.uid}`} profile={{ ...savedProfile, uid: user.uid, badges: ownBadges }} viewerUid={user.uid} call={callFeature} getToken={getPhotoToken} />}
            {screen === 'person' && (selectedProfile ? <>
              <MemberProfile key={selectedProfile.uid} profile={selectedProfile} viewerUid={user.uid} photos={selectedProfile.photos}
                matchId={selectedMatch?.matchId} call={callFeature} getToken={getPhotoToken}
                onBlocked={() => removeProfile(selectedProfile.uid)} signalBusy={featureBusy || signalBusy}
                onPromptSignal={selectedMatch ? undefined : prompt => signalAboutAnswer(selectedProfile.uid, prompt)} />
              {selectedMatch ? <TouchableOpacity accessibilityRole="button" style={styles.secondaryButton} onPress={() => navigate('chats', selectedMatch)}><Text style={styles.secondaryButtonText}>Open chat</Text></TouchableOpacity> : signalActions(selectedProfile.uid)}
              <SafetyActions targetUid={selectedProfile.uid} matchId={selectedMatch?.matchId} call={callFeature} onBlocked={() => removeProfile(selectedProfile.uid)} />
            </> : (feedStatus === 'loading' && browsing) || (viewingMatches && matchesStatus === 'loading') ? <RilvaLoading label="Loading this profile…" /> : <Text style={styles.panelCopy}>This profile is unavailable.</Text>)}
            {screen === 'assistant' && <RilvaAssistant key={`assistant:${user.uid}`} askAI={askRilvaAI} />}
            {(guided || screen === 'edit') ? <View style={styles.featurePanel}>
                {guided && <>
                  <View style={styles.setupHeader}>
                    <Text accessibilityLiveRegion="polite" style={styles.setupProgress}>Step {setupStep + 1} of {SETUP_STEPS.length}</Text>
                    <TouchableOpacity accessibilityRole="button" disabled={setupBusy} onPress={() => { Keyboard.dismiss(); setProfileStatus(''); navigate('discover'); }} style={styles.setupLink}><Text style={styles.link}>Finish later</Text></TouchableOpacity>
                  </View>
                  <View accessibilityRole="progressbar" accessibilityLabel="Profile setup progress" accessibilityValue={{ min: 0, max: SETUP_STEPS.length, now: setupStep + 1 }} style={styles.setupTrack}>
                    {SETUP_STEPS.map((step, index) => <View key={step} style={[styles.setupSegment, index <= setupStep && styles.setupSegmentActive]} />)}
                  </View>
                  <Text accessibilityRole="header" style={styles.setupTitle}>{SETUP_STEPS[setupStep]}</Text>
                </>}
                {profileLoading ? <RilvaLoading label="Loading your profile…" /> : null}
                {profileLoadError ? <View><Text accessibilityLiveRegion="polite" style={styles.warning}>{profileLoadError}</Text><TouchableOpacity accessibilityRole="button" onPress={() => setProfileReload(value => value + 1)}><Text style={styles.link}>Retry loading my profile</Text></TouchableOpacity></View> : null}
                {!profileLoading && !profileLoadError ? <>
                {!guided && <ProfileBadges badges={ownBadges} />}
                {(!guided || setupStep === 0) && <>
                {guided && <Text style={styles.setupCopy}>Start with the basics. You’ll see your profile before anyone else does.</Text>}
                <TouchableOpacity accessibilityRole="checkbox" accessibilityState={{ checked: profileConsent }} disabled={featureBusy} onPress={() => setProfileConsent(value => !value)} style={styles.consentRow}><Text style={styles.consentText}>{profileConsent ? '☑' : '☐'} I am 18 or older, accept the community rules and acknowledge the privacy notice.</Text></TouchableOpacity>
                <TouchableOpacity onPress={() => Linking.openURL('https://rilva.date/safety.html')}><Text style={styles.link}>Read community rules & privacy</Text></TouchableOpacity>
                <TextInput accessibilityLabel="Display name" editable={!featureBusy} style={styles.featureInput} value={profileName} onChangeText={setProfileName} placeholder="Display name" placeholderTextColor="#78675d" maxLength={40} />
                <TextInput accessibilityLabel="Your age" editable={!featureBusy} style={styles.featureInput} value={profileAge} onChangeText={setProfileAge} placeholder="Age (18+)" placeholderTextColor="#78675d" keyboardType="number-pad" maxLength={3} />
                <TextInput accessibilityLabel="City" editable={!featureBusy} style={styles.featureInput} value={profileCity} onChangeText={setProfileCity} placeholder="City (not exact location)" placeholderTextColor="#78675d" maxLength={60} />
                <Text style={styles.label}>MY GENDER</Text>
                <View style={styles.vibeRow}>{GENDER_OPTIONS.map(option => <TouchableOpacity key={option.value} accessibilityRole="radio" accessibilityLabel={`My gender: ${option.label}`} accessibilityState={{ checked: profileGender === option.value }} disabled={featureBusy} style={[styles.vibeChip, profileGender === option.value && styles.vibeChipSelected]} onPress={() => setProfileGender(option.value)}><Text style={[styles.vibeText, profileGender === option.value && styles.vibeTextSelected]}>{option.label}</Text></TouchableOpacity>)}</View>
                </>}
                {guided && setupStep === 1 && <Text style={styles.setupCopy}>Choose a clear photo of yourself for your cover. You can add photos later if you prefer.</Text>}
                {(!guided || setupStep === 2) && <>
                {guided && <Text style={styles.setupCopy}>Tell us who you’d like to meet and what kind of connection you’re looking for.</Text>}
                <Text style={styles.label}>I WOULD LIKE TO MEET</Text>
                <Text style={styles.panelCopy}>Choose one or more.</Text>
                <View style={styles.vibeRow}>{GENDER_OPTIONS.map(option => {
                  const choices = profileLookingFor.split(',').map(value => value.trim()).filter(Boolean);
                  const selected = choices.includes(option.value);
                  return <TouchableOpacity key={option.value} accessibilityRole="checkbox" accessibilityLabel={`Meet: ${option.label}`} accessibilityState={{ checked: selected }} disabled={featureBusy} style={[styles.vibeChip, selected && styles.vibeChipSelected]} onPress={() => setProfileLookingFor((selected ? choices.filter(value => value !== option.value) : [...choices, option.value]).join(', '))}><Text style={[styles.vibeText, selected && styles.vibeTextSelected]}>{option.label}</Text></TouchableOpacity>;
                })}</View>
                <Text style={styles.label}>PREFERRED AGE RANGE</Text>
                <View style={styles.rangeRow}><TextInput accessibilityLabel="Minimum preferred age" editable={!featureBusy} style={[styles.featureInput, styles.rangeInput]} value={profileMinAge} onChangeText={setProfileMinAge} placeholder="Min age" placeholderTextColor="#78675d" keyboardType="number-pad" maxLength={3} /><Text style={styles.panelCopy}>to</Text><TextInput accessibilityLabel="Maximum preferred age" editable={!featureBusy} style={[styles.featureInput, styles.rangeInput]} value={profileMaxAge} onChangeText={setProfileMaxAge} placeholder="Max age" placeholderTextColor="#78675d" keyboardType="number-pad" maxLength={3} /></View>
                <Text style={styles.label}>DATING INTENTION</Text>
                <View style={styles.vibeRow}>{['Meaningful', 'Exploring', 'Meeting people'].map(value => <TouchableOpacity key={value} accessibilityRole="radio" accessibilityState={{ checked: matchIntent === value }} disabled={featureBusy} style={[styles.vibeChip, matchIntent === value && styles.vibeChipSelected]} onPress={() => setMatchIntent(value)}><Text style={[styles.vibeText, matchIntent === value && styles.vibeTextSelected]}>{value}</Text></TouchableOpacity>)}</View>
                <Text style={styles.label}>YOUR PACE</Text>
                <View style={styles.vibeRow}>{['Slow & thoughtful', 'A little of both', 'Meet sooner'].map(value => <TouchableOpacity key={value} accessibilityRole="radio" accessibilityState={{ checked: matchPace === value }} disabled={featureBusy} style={[styles.vibeChip, matchPace === value && styles.vibeChipSelected]} onPress={() => setMatchPace(value)}><Text style={[styles.vibeText, matchPace === value && styles.vibeTextSelected]}>{value}</Text></TouchableOpacity>)}</View>
                <Text style={styles.label}>ABOUT ME</Text>
                <TextInput accessibilityLabel="Profile bio" editable={!featureBusy} style={[styles.featureInput, styles.featureMultiline]} value={profileBio} onChangeText={setProfileBio} placeholder="A little about you (optional)" placeholderTextColor="#78675d" multiline maxLength={500} />
                <ProfileBioHelp key={user.uid} askAI={askRilvaAI} onApply={setProfileBio} />
                <PromptEditor value={profilePrompts} onChange={setProfilePrompts} disabled={featureBusy} />
                <CompatibilityQuestions value={connectionPreferences} onChange={setConnectionPreferences} disabled={featureBusy} />
                <TextInput accessibilityLabel="Interests" editable={!featureBusy} style={styles.featureInput} value={matchInterests} onChangeText={setMatchInterests} placeholder="Interests, comma-separated (optional)" placeholderTextColor="#78675d" maxLength={300} />
                </>}
                {(!guided || setupStep === 1) && <PhotoManager key={user.uid} uid={user.uid} call={callFeature} getToken={getPhotoToken} published={profilePublished}
                  onMainChanged={() => setPhotoVerified(false)}
                  onPhotosChange={guided ? setSetupPhotos : undefined} onBusyChange={guided ? setSetupPhotoBusy : undefined} />}
                {guided && setupStep === 3 && <MemberProfile profile={{ ...profileDraft(), uid: user.uid, badges: ownBadges }} viewerUid={user.uid} photos={setupPhotos} call={callFeature} getToken={getPhotoToken} />}
                {(!guided || setupStep === 3) && <Text style={styles.setupCopy}>When you publish, eligible members can see your display name, age, city, bio, prompt answers, connection preferences, photos, interests, dating intention, and pace.</Text>}
                {profileStatus ? <Text accessibilityLiveRegion="polite" style={styles.ritualMessage}>{profileStatus}</Text> : null}
                <TouchableOpacity accessibilityRole="button" style={[styles.primaryButton, setupBusy && styles.buttonDisabled]} onPress={guided && setupStep < 3 ? continueSetup : saveMatchPreferences} disabled={setupBusy}>
                  {featureBusy ? <ActivityIndicator color={COLORS.white} /> : <><Text style={styles.primaryButtonText}>{guided && setupStep < 3 ? (setupStep === 2 ? 'Preview my profile' : 'Continue') : profilePublished ? 'Update & discover' : 'Publish profile & discover'}</Text><Text style={styles.arrow}>→</Text></>}
                </TouchableOpacity>
                {guided && setupStep > 0 && <TouchableOpacity accessibilityRole="button" disabled={setupBusy} style={styles.setupLink} onPress={() => jumpSetupStep(setupStep - 1)}><Text style={styles.link}>Back to {SETUP_STEPS[setupStep - 1].toLowerCase()}</Text></TouchableOpacity>}
                </> : null}
              </View> : null}
            {(screen === 'discover' || screen === 'search') && <DiscoveryScreen
              search={screen === 'search'} query={query} setQuery={setQuery} intention={searchIntention} setIntention={setSearchIntention}
              cards={matchCards} index={introductionIndex} setIndex={index => setDiscoveryFeed(feed => ({ ...feed, index }))} uid={user.uid} getToken={getPhotoToken}
              status={feedStatus} feedError={feedError} loadingProfile={profileLoading} profileError={profileLoadError} published={profilePublished}
              hasProfile={!!savedProfile} busy={featureBusy || signalBusy} signalingUid={signalingUid} onSearch={() => navigate('search')} onEdit={() => navigate(savedProfile ? 'edit' : 'setup')}
              hasMore={!!discoveryFeed.nextCursor} onMore={() => loadMatchCandidates(true, true)}
              onResume={() => setDiscoveryPreference(true)} onRefresh={() => loadMatchCandidates(true)}
              onOpen={openProfile} onSignal={uid => respondToProfile(uid, true)} onPass={uid => respondToProfile(uid, false)}
              call={callFeature} onBlocked={removeProfile}
            />}
              {screen === 'matches' ? <View style={styles.featurePanel}>
                <Text style={styles.panelTitle}>Mutual connections</Text>
                <Text style={styles.panelCopy}>Choose one of your real mutual matches. Rilva compares the intentions and interests you both added to your profiles, then offers conversation starters.</Text>
                <TouchableOpacity style={styles.secondaryButton} onPress={loadMyMatches} disabled={featureBusy}><Text style={styles.secondaryButtonText}>Refresh matches</Text></TouchableOpacity>
                {matchesStatus === 'loading' && <RilvaLoading label="Loading your matches…" />}
                {matchesStatus === 'ready' && !myMatches.length && <><Text style={styles.panelCopy}>When you both send a Signal, your match appears here.</Text>{link('Discover people','discover')}</>}
                {myMatches.map(({ matchId, person }) => <View key={matchId} style={styles.matchCard}>
                  <TouchableOpacity accessibilityRole="button" accessibilityLabel={`View ${person.name}’s profile`}
                    style={styles.matchIdentity} onPress={() => openProfile(person.uid)}>
                    <View style={styles.matchMonogram}><Text accessible={false} style={styles.matchInitial}>{Array.from(person.name || 'R')[0].toUpperCase()}</Text></View>
                    <View style={styles.matchIdentityCopy}>
                      <Text numberOfLines={1} style={styles.personName}>{person.name}{person.age ? ', ' + person.age : ''}</Text>
                      <Text numberOfLines={1} style={styles.panelCopy}>{[person.city, person.intention].filter(Boolean).join(' · ')}</Text>
                    </View>
                    <Text style={styles.link}>View profile</Text>
                  </TouchableOpacity>
                  <ProfileBadges badges={person.badges} variant="profile" />
                  {!!person.interests?.length && <View style={styles.vibeRow}>
                    {person.interests.slice(0, 3).map(interest => <View key={interest} style={styles.vibeChip}><Text style={styles.vibeText}>{interest}</Text></View>)}
                  </View>}
                  <View style={styles.matchActions}>
                    <TouchableOpacity accessibilityRole="button" style={[styles.actionButton, styles.actionButtonPrimary]} onPress={() => navigate('chats', { matchId, person })}><Text style={styles.primaryButtonText}>Open chat</Text></TouchableOpacity>
                    <TouchableOpacity accessibilityRole="button" style={styles.actionButton} disabled={featureBusy} onPress={() => analyzeChemistry(matchId)}><Text style={styles.subtleLink}>Check chemistry</Text></TouchableOpacity>
                  </View>
                </View>)}
                {chemistryResult ? <Text style={styles.resultCard}>{chemistryResult}</Text> : null}
              </View> : null}

              {screen === 'wingman' ? <View style={styles.featurePanel}>
                <Text style={styles.panelTitle}>Keep the reply yours.</Text>
                <Text style={styles.panelCopy}>Paste only the message context you choose. Rilva suggests a draft; it never sends messages for you.</Text>
                <TextInput style={[styles.featureInput, styles.featureMultiline]} value={wingmanContext} onChangeText={setWingmanContext} placeholder="What did they say? Add any context that matters…" placeholderTextColor="#a39187" multiline maxLength={1600} />
                <Text style={styles.label}>PICK A VIBE</Text>
                <View style={styles.vibeRow}>{['Confident', 'Playful', 'Natural'].map(vibe => <TouchableOpacity key={vibe} style={[styles.vibeChip, wingmanVibe === vibe && styles.vibeChipSelected]} onPress={() => setWingmanVibe(vibe)}><Text style={[styles.vibeText, wingmanVibe === vibe && styles.vibeTextSelected]}>{vibe}</Text></TouchableOpacity>)}</View>
                <TouchableOpacity style={styles.consentRow} onPress={() => setFeatureConsent(!featureConsent)} accessibilityRole="checkbox" accessibilityState={{ checked: featureConsent }}><Text style={styles.consentBox}>{featureConsent ? '✓' : ''}</Text><Text style={styles.consentText}>Send this context to Rilva AI for a draft. Don’t include passwords or identity documents.</Text></TouchableOpacity>
                {featureBusy ? <RilvaLoading compact label="Wingman is drafting…" />
                  : <TouchableOpacity style={styles.primaryButton} onPress={draftWingman}><Text style={styles.primaryButtonText}>Draft a reply</Text><Text style={styles.arrow}>→</Text></TouchableOpacity>}
                {wingmanReply ? <Text selectable style={styles.resultCard}>{wingmanReply}</Text> : null}
              </View> : null}

              {screen === 'learning' && (learningOwner !== user.uid ? (
                learningLoadError ? <View style={styles.featurePanel}>
                  <Text accessibilityLiveRegion="polite" style={styles.panelCopy}>{learningLoadError}</Text>
                  <TouchableOpacity accessibilityRole="button" style={styles.secondaryButton} onPress={() => setLearningReload(value => value + 1)}><Text style={styles.secondaryButtonText}>Try again</Text></TouchableOpacity>
                </View> : <RilvaLoading label="Loading private reflections…" />
              ) : <View style={styles.featurePanel}>
                <Text style={styles.panelTitle}>A little wiser, at your pace.</Text>
                <Text style={styles.panelCopy}>Reflect on how a date felt. After a few reflections, Rilva summarizes your own patterns in pace and connection—never ranks your dates or other people. Notes are stored in Firebase, not end-to-end encrypted.</Text>
                {reflectionId ? <TouchableOpacity onPress={() => { setReflectionId(''); setDateReflection(''); setDateTakeaway(''); setDateRating(3); setDatePaceFit(''); setFeatureMessage(''); }} style={styles.centerLink}><Text style={styles.link}>Start a new date reflection</Text></TouchableOpacity> : null}
                <Text style={styles.label}>HOW DID THE CONNECTION FEEL?</Text>
                <View style={styles.ratingRow}>{[1, 2, 3, 4, 5].map(value => <TouchableOpacity key={value} style={[styles.ratingChip, dateRating === value && styles.vibeChipSelected]} onPress={() => setDateRating(value)}><Text style={[styles.vibeText, dateRating === value && styles.vibeTextSelected]}>{value}</Text></TouchableOpacity>)}</View>
                <Text style={styles.label}>HOW DID THE PACE FEEL?</Text>
                <View style={styles.vibeRow}>{[['too-slow', 'Too slow'], ['right', 'Just right'], ['too-fast', 'Too fast']].map(([value, label]) => <TouchableOpacity key={value} style={[styles.vibeChip, datePaceFit === value && styles.vibeChipSelected]} onPress={() => setDatePaceFit(value)}><Text style={[styles.vibeText, datePaceFit === value && styles.vibeTextSelected]}>{label}</Text></TouchableOpacity>)}</View>
                <TextInput style={[styles.featureInput, styles.featureMultiline]} value={dateReflection} onChangeText={setDateReflection} placeholder="How did you feel during and after the date?" placeholderTextColor="#a39187" multiline maxLength={800} />
                <TextInput style={[styles.featureInput, styles.featureMultiline]} value={dateTakeaway} onChangeText={setDateTakeaway} placeholder="What would you like to remember for next time?" placeholderTextColor="#a39187" multiline maxLength={500} />
                <TouchableOpacity style={[styles.primaryButton, featureBusy && styles.buttonDisabled]} onPress={saveLearningReflection} disabled={featureBusy}><Text style={styles.primaryButtonText}>{featureBusy ? 'Saving…' : 'Save my private reflection'}</Text><Text style={styles.arrow}>→</Text></TouchableOpacity>
                {learningInsight ? <Text style={styles.resultCard}>{learningInsight}</Text> : null}
                {reflectionId ? <TouchableOpacity style={styles.clearAnswer} onPress={async () => { try { await callFeature('deleteDateReflection', { id: reflectionId }); setDateReflection(''); setDateTakeaway(''); setReflectionId(''); const [history, insight] = await Promise.all([callFeature('listDateReflections'), callFeature('getLearningInsights')]); setReflectionHistory(history.data.reflections || []); setLearningInsight(insight.data.insight || ''); setFeatureMessage('Your private reflection was deleted from your Rilva account.'); } catch (error) { setFeatureMessage(error.message || 'Could not delete your reflection.'); } }}><Text style={styles.subtleLink}>Delete this reflection</Text></TouchableOpacity> : null}
                {reflectionHistory.length > 1 ? <View style={styles.reflectionHistory}><Text style={styles.label}>YOUR RECENT REFLECTIONS</Text>{reflectionHistory.filter(item => item.id !== reflectionId).map(item => <TouchableOpacity key={item.id} style={styles.historyItem} onPress={() => { setReflectionId(item.id); setDateReflection(item.reflection); setDateTakeaway(item.takeaway); setDateRating(item.rating || 3); setDatePaceFit(item.paceFit || ''); }}><Text style={styles.historyTitle}>{item.createdAt ? new Date(item.createdAt).toLocaleDateString() : 'Date reflection'} · {item.rating || '—'}/5</Text><Text numberOfLines={2} style={styles.panelCopy}>{item.takeaway || item.reflection || 'Private reflection'}</Text></TouchableOpacity>)}</View> : null}
              </View>)}

              {screen === 'nearby' ? <View style={styles.featurePanel}>
                <Text style={styles.panelTitle}>Local, only if you want it.</Text>
                <Text style={styles.panelCopy}>Choose whether to see a city-level count of new members from the last 7 days. Rilva uses the city on your profile only; exact location is never requested or shared.</Text>
                <TouchableOpacity style={styles.consentRow} onPress={() => setNearbyPreference(!nearbyEnabled)} accessibilityRole="switch" accessibilityState={{ checked: nearbyEnabled }}><Text style={styles.switchTrack}>{nearbyEnabled ? 'ON' : 'OFF'}</Text><Text style={styles.consentText}>Show me city-level new member activity</Text></TouchableOpacity>
                {nearbyEnabled ? <TouchableOpacity style={styles.secondaryButton} onPress={refreshNearbyPulse} disabled={featureBusy}><Text style={styles.secondaryButtonText}>{featureBusy ? 'Checking…' : 'Check nearby activity'}</Text></TouchableOpacity> : null}
                {nearbyPulse ? <Text style={styles.resultCard}>{nearbyPulse.newMembersThisWeek} new {nearbyPulse.newMembersThisWeek === 1 ? 'member' : 'members'} in {nearbyPulse.city} this week</Text> : null}
                <Text style={styles.ritualFootnote}>This version shows a city-level count when you check. Push alerts require separate device notification setup.</Text>
              </View> : null}
              {featureMessage ? <Text accessibilityLiveRegion="polite" style={styles.ritualMessage}>{featureMessage}</Text> : null}
              {screen === 'wingman' ? <Text style={styles.aiPrivacyNote}>AI replies are generated by the server-side Rilva AI provider. Only text you submit is shared; don’t include identifying or sensitive details.</Text> : null}
            {screen === 'settings' && <>
              {savedProfile && <TouchableOpacity accessibilityRole="button" style={styles.secondaryButton} disabled={featureBusy || profileLoading} onPress={() => setDiscoveryPreference(!profilePublished)}><Text style={styles.secondaryButtonText}>{profilePublished ? 'Pause discovery' : 'Resume discovery'}</Text></TouchableOpacity>}
              {link('Notifications', 'notifications')}
              {link('Safety & support', 'safety')}
              <Text style={styles.signedInAs}>Signed in as {user.email}</Text>
              <TouchableOpacity accessibilityRole="button" style={styles.secondaryButton} onPress={signOutSafely}><Text style={styles.secondaryButtonText}>Sign out</Text></TouchableOpacity>
            </>}
            {screen === 'safety' && <>
            <SafetySupport key={user.uid} call={callFeature} onUnblocked={() => {
              if (auth.currentUser?.uid === user.uid) resetDiscoveryFeed(user.uid);
            }} />
            <AccountSafety moderator={moderator} onModeration={() => setModerationOpen(true)} onDelete={async password => {
              const current = auth.currentUser;
              if (!current?.email) throw new Error('Sign in again before deleting your account.');
              await reauthenticateWithCredential(current, EmailAuthProvider.credential(current.email, password));
              await current.getIdToken(true);
              await callFeature('requestAccountDeletion', { confirmation: 'DELETE' });
              // Remote deletion is committed; local storage errors cannot undo it.
              try { const keys = (await AsyncStorage.getAllKeys()).filter(key => key.startsWith(`rilva:daily:${current.uid}:`)); await AsyncStorage.multiRemove(keys); } catch {}
              setModerationOpen(false); navigate('discover');
              try { await signOut(auth); } catch { setUser(null); }
            }} />
            {moderationOpen ? <ModerationScreen call={callFeature} onClose={() => setModerationOpen(false)} /> : null}
            </>}
            <NotificationSettings key={`notifications:${user.uid}`} uid={user.uid} call={callFeature} visible={screen === 'notifications'} onOpenMessages={() => navigate('chats')} />
          </ScrollView>
          {!guided && !showingMatch && !keyboardVisible && <View style={[styles.dock, wrapDock && styles.wrappedDock]}>{DOCK.map(([id,label,icon]) => {
            const selected = tabFor(screen === 'assistant' ? assistantFrom : screen, profileDetail?.from) === id;
            return <TouchableOpacity key={id} style={[styles.dockItem, wrapDock && styles.wrappedDockItem, selected && styles.dockSelected]} accessibilityRole="tab" accessibilityLabel={label} accessibilityState={{selected}} onPress={() => navigate(id)}>
              <Text allowFontScaling={false} style={styles.dockIcon}>{icon}</Text><Text style={styles.dockLabel}>{label}</Text>
            </TouchableOpacity>;
          })}</View>}
        </View>
        </KeyboardAvoidingView>
      </SafeAreaView>
    );
  }

  const needsVerification = Boolean(user && !user.emailVerified);
  const isSignup = mode === 'signup';

  return (
    <SafeAreaView style={styles.safe}>
      <ExpoStatusBar style="dark" />
      <KeyboardAvoidingView
        style={styles.flex}
        behavior="padding"
      >
        <ScrollView
          contentContainerStyle={[styles.scrollContent, { paddingHorizontal: gutter }]}
          keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag"
        >
          <View style={[styles.card, compact && styles.cardCompact]}>
            <Brand compact={compact} />
            <View style={styles.authHeading}>
              <Text style={styles.eyebrow}>{needsVerification ? 'ONE LAST THING' : 'A MORE THOUGHTFUL WAY TO MEET'}</Text>
              <View style={styles.sparkle}><Text allowFontScaling={false} style={styles.sparkleText}>{needsVerification ? '✉' : '✦'}</Text></View>
            </View>
            <Text style={[styles.title, compact && styles.titleCompact]}>
              {needsVerification ? <>Check your{'\n'}<Text style={styles.titleAccent}>inbox.</Text></> : isSignup ? <>Make room for{'\n'}<Text style={styles.titleAccent}>something real.</Text></> : <>Good dates{'\n'}<Text style={styles.titleAccent}>start here.</Text></>}
            </Text>
            <Text style={styles.subtitle}>
              {needsVerification
                ? `We sent a verification link to ${user.email}. Verify your address to continue.`
                : isSignup
                  ? 'Create your account and start meeting with a little more intention.'
                  : 'Sign in to return to your thoughtful introductions and conversations.'}
            </Text>

            {!needsVerification ? (
              <View style={styles.form}>
                {isSignup ? (
                  <>
                  <TouchableOpacity accessibilityRole="checkbox" accessibilityState={{ checked: signupConsent }} disabled={busy} onPress={() => setSignupConsent(value => !value)} style={styles.consentRow}><Text style={styles.consentText}>{signupConsent ? '☑' : '☐'} I am 18 or older and accept the community rules.</Text></TouchableOpacity>
                  <TouchableOpacity onPress={() => Linking.openURL('https://rilva.date/safety.html')}><Text style={styles.link}>Community rules, terms & privacy</Text></TouchableOpacity>
                  <TextField label="Your name" value={name} onChangeText={setName} placeholder="How should we call you?" autoComplete="name" autoCapitalize="words" />
                  </>
                ) : null}
                <TextField label="Email address" value={email} onChangeText={setEmail} placeholder="you@example.com" keyboardType="email-address" autoComplete="email" />
                <TextField label="Password" value={password} onChangeText={setPassword} placeholder={isSignup ? 'At least 10 characters' : 'Your password'} secureTextEntry autoComplete={isSignup ? 'new-password' : 'current-password'} />
                {isSignup ? (
                  <TextField label="Confirm password" value={confirmPassword} onChangeText={setConfirmPassword} placeholder="Enter it again" secureTextEntry autoComplete="new-password" />
                ) : (
                  <TouchableOpacity onPress={submitPasswordReset} disabled={busy} style={styles.forgot}>
                    <Text style={styles.link}>Forgot password?</Text>
                  </TouchableOpacity>
                )}
                <TouchableOpacity
                  style={[styles.primaryButton, busy && styles.buttonDisabled]}
                  onPress={isSignup ? submitSignup : submitLogin}
                  disabled={busy}
                  accessibilityRole="button"
                >
                  {busy ? <ActivityIndicator color={COLORS.white} /> : (
                    <><Text style={styles.primaryButtonText}>{isSignup ? 'Create your account' : 'Sign in'}</Text><Text style={styles.arrow}>→</Text></>
                  )}
                </TouchableOpacity>
              </View>
            ) : (
              <View style={styles.form}>
                <TouchableOpacity
                  style={[styles.primaryButton, busy && styles.buttonDisabled]}
                  onPress={finishVerification}
                  disabled={busy}
                >
                  {busy ? <ActivityIndicator color={COLORS.white} /> : (
                    <><Text style={styles.primaryButtonText}>I’ve verified my email</Text><Text style={styles.arrow}>→</Text></>
                  )}
                </TouchableOpacity>
                <TouchableOpacity onPress={resendVerification} disabled={busy} style={styles.centerLink}>
                  <Text style={styles.link}>Resend verification email</Text>
                </TouchableOpacity>
                <TouchableOpacity onPress={signOutSafely} disabled={busy} style={styles.centerLink}>
                  <Text style={styles.subtleLink}>Use a different account</Text>
                </TouchableOpacity>
              </View>
            )}

            {message ? <Text accessibilityLiveRegion="polite" style={styles.message}>{message}</Text> : null}
            {!needsVerification ? (
              <View style={styles.switchRow}>
                <Text style={styles.switchText}>{isSignup ? 'Already have an account?' : 'New to Rilva?'}</Text>
                <TouchableOpacity onPress={() => { setMessage(''); setMode(isSignup ? 'login' : 'signup'); }}>
                  <Text style={styles.link}>{isSignup ? 'Sign in' : 'Create an account'}</Text>
                </TouchableOpacity>
              </View>
            ) : null}
            <View style={styles.privacy}>
              <Text style={styles.privacyMark}>⌁</Text>
              <Text style={styles.privacyText}>Your password is secured by Firebase Authentication.</Text>
            </View>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: COLORS.paper },
  flex: { flex: 1 },
  loading: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: COLORS.paper },
  scrollContent: { flexGrow: 1, justifyContent: 'center', paddingVertical: 16 },
  card: {
    width: '100%',
    maxWidth: 500,
    alignSelf: 'center',
    overflow: 'hidden',
    paddingHorizontal: 25,
    paddingTop: 27,
    paddingBottom: 23,
    borderWidth: 1,
    borderColor: COLORS.white,
    borderRadius: 28,
    backgroundColor: '#fffaf5',
    shadowColor: '#633e29',
    shadowOpacity: 0.1,
    shadowRadius: 25,
    shadowOffset: { width: 0, height: 12 },
    elevation: 4,
  },
  cardCompact: { paddingHorizontal: 16, paddingTop: 19, paddingBottom: 17 },
  brandRow: { minHeight: 34, flexDirection: 'row', alignItems: 'center', gap: 4 },
  brandHeart: { color: COLORS.coral, fontSize: 25, marginRight: 6 },
  brandName: { color: COLORS.ink, fontFamily: Platform.OS === 'ios' ? 'Georgia-Bold' : 'serif', fontSize: 31, fontWeight: '700', letterSpacing: -2 },
  brandTagline: { marginLeft: 'auto', flexShrink: 1, textAlign: 'right', color: '#9b7769', fontSize: 8, fontWeight: '600', letterSpacing: 1 },
  brandAssistant: { marginLeft: 'auto', flexShrink: 1, minHeight: 44, justifyContent: 'center', paddingHorizontal: 10, paddingVertical: 4, borderRadius: 22, borderWidth: 1, borderColor: '#e9c8bb', backgroundColor: '#fff4ec' },
  brandAssistantText: { color: '#a63b35', fontSize: 14, fontWeight: '700', textAlign: 'center' },
  authHeading: { marginTop: 18, marginBottom: 7, flexDirection: 'row', alignItems: 'center', gap: 10 },
  sparkle: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: '#e9c9b8',
    borderRadius: 22,
    backgroundColor: '#fff7f0',
  },
  sparkleText: { color: COLORS.coral, fontSize: 24 },
  eyebrow: { flex: 1, color: '#c8584d', fontSize: 9, fontWeight: '700', letterSpacing: 1.05 },
  title: { color: COLORS.ink, fontFamily: Platform.OS === 'ios' ? 'Georgia' : 'serif', fontSize: 37, fontWeight: '700', lineHeight: 41, letterSpacing: -1.1 },
  titleCompact: { fontSize: 31, lineHeight: 36 },
  titleAccent: { color: '#d4453d', fontStyle: 'italic', fontWeight: '400' },
  subtitle: { maxWidth: 310, marginTop: 12, marginBottom: 21, color: COLORS.muted, fontSize: 13, lineHeight: 20 },
  form: { gap: 12 },
  field: { gap: 6 },
  label: { color: '#76675f', fontSize: 9, fontWeight: '700', letterSpacing: 1, textTransform: 'uppercase' },
  input: {
    minHeight: 47,
    paddingHorizontal: 13,
    paddingVertical: 10,
    borderWidth: 1,
    borderColor: COLORS.line,
    borderRadius: 13,
    backgroundColor: COLORS.white,
    color: COLORS.ink,
    fontSize: 14,
  },
  forgot: { alignSelf: 'flex-end', paddingVertical: 2 },
  link: { color: '#b6443b', fontSize: 11, fontWeight: '700' },
  primaryButton: {
    minHeight: 50,
    marginTop: 3,
    paddingHorizontal: 18,
    paddingVertical: 9,
    gap: 8,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderRadius: 26,
    backgroundColor: COLORS.coral,
    shadowColor: COLORS.coral,
    shadowOpacity: 0.2,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 6 },
    elevation: 3,
  },
  buttonDisabled: { opacity: 0.7 },
  primaryButtonText: { flexShrink: 1, color: COLORS.white, fontSize: 14, fontWeight: '700' },
  arrow: { color: COLORS.white, fontSize: 22 },
  centerLink: { alignItems: 'center', paddingVertical: 4 },
  subtleLink: { color: '#85766e', fontSize: 11 },
  message: { marginTop: 10, color: COLORS.error, fontSize: 11, lineHeight: 16 },
  switchRow: { marginTop: 16, flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', alignItems: 'center', gap: 7 },
  switchText: { color: '#81736b', fontSize: 11 },
  privacy: { marginTop: 19, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6 },
  privacyMark: { color: '#b87767', fontSize: 15 },
  privacyText: { flexShrink: 1, color: '#9a8980', fontSize: 9, textAlign: 'center' },
  dock: { flexDirection: 'row', borderTopWidth: 1, borderColor: '#eadbd0', paddingVertical: 4 },
  dockItem: { flex: 1, minWidth: 0, minHeight: 52, paddingVertical: 4, alignItems: 'center', justifyContent: 'center', borderRadius: 14 },
  wrappedDock: { flexWrap: 'wrap' },
  wrappedDockItem: { flex: 0, width: '50%', flexBasis: '50%' },
  dockSelected: { backgroundColor: '#f7e4db' }, dockIcon: { color: '#833d38', fontSize: 20 }, dockLabel: { color: '#4b312d', fontSize: 12, fontWeight: '600', textAlign: 'center' },
  home: { flex: 1, width: '100%', maxWidth: 640, alignSelf: 'center', paddingTop: 16, paddingBottom: 12 },
  homeCompact: { paddingTop: 7, paddingBottom: 6 },
  homeContent: { flex: 1, justifyContent: 'center', paddingBottom: 30 },
  homeTitle: { marginTop: 12, color: COLORS.ink, fontFamily: Platform.OS === 'ios' ? 'Georgia' : 'serif', fontSize: 44, fontWeight: '700', lineHeight: 48 },
  homeTitleAccent: { color: COLORS.coral, fontStyle: 'italic', fontWeight: '400' },
  bodyText: { marginTop: 12, color: COLORS.muted, fontSize: 14, lineHeight: 21 },
  warning: { marginTop: 14, padding: 12, borderRadius: 12, backgroundColor: '#fff1df', color: '#79532c', fontSize: 12, lineHeight: 17 },
  secondaryButton: { minHeight: 48, paddingVertical: 6, paddingHorizontal: 10, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: COLORS.line, borderRadius: 24, backgroundColor: COLORS.white },
  secondaryButtonText: { color: COLORS.plum, fontSize: 13, fontWeight: '700', textAlign: 'center' },
  ritualScroll: { flex: 1, marginTop: 20 },
  ritualScrollCompact: { marginTop: 10 },
  ritualContent: { paddingBottom: 26 },
  ritualCard: { marginTop: 17, padding: 18, borderWidth: 1, borderColor: '#ecdcd1', borderRadius: 21, backgroundColor: COLORS.white },
  ritualCardHead: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  ritualIcon: { color: COLORS.coral, fontSize: 20 },
  ritualEyebrow: { color: '#a36f60', fontSize: 9, fontWeight: '700', letterSpacing: 1.1 },
  sparkPrompt: { marginTop: 14, color: COLORS.ink, fontFamily: Platform.OS === 'ios' ? 'Georgia' : 'serif', fontSize: 24, lineHeight: 31, fontWeight: '600' },
  ritualHelper: { marginTop: 9, color: COLORS.muted, fontSize: 12, lineHeight: 18 },
  sparkInput: { minHeight: 105, marginTop: 14, padding: 13, borderWidth: 1, borderColor: COLORS.line, borderRadius: 14, backgroundColor: '#fffaf6', color: COLORS.ink, fontSize: 14, lineHeight: 21 },
  answerMeta: { marginTop: 7, marginBottom: 12, flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between' },
  ritualFootnote: { color: '#9a8980', fontSize: 10 },
  clearAnswer: { alignSelf: 'center', padding: 11 },
  moodTitle: { marginTop: 12, color: COLORS.ink, fontFamily: Platform.OS === 'ios' ? 'Georgia' : 'serif', fontSize: 20, fontWeight: '600' },
  moodOptions: { gap: 8, marginTop: 15 },
  moodOption: { minHeight: 61, paddingHorizontal: 13, paddingVertical: 10, flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderColor: COLORS.line, borderRadius: 14, backgroundColor: '#fffaf6' },
  moodOptionSelected: { borderColor: COLORS.coral, backgroundColor: '#fff0e9' },
  moodCopy: { flex: 1 },
  moodLabel: { color: COLORS.ink, fontSize: 13, fontWeight: '700' },
  moodLabelSelected: { color: '#a63b35' },
  moodDetail: { marginTop: 3, color: COLORS.muted, fontSize: 10 },
  moodCheck: { color: '#b5a69d', fontSize: 20, marginLeft: 10 },
  moodCheckSelected: { color: COLORS.coral },
  ritualMessage: { marginTop: 14, color: '#7d594d', textAlign: 'center', fontSize: 11, lineHeight: 16 },
  featureSection: { marginTop: 28 },
  featureTitle: { marginTop: 8, marginBottom: 12, color: COLORS.ink, fontFamily: Platform.OS === 'ios' ? 'Georgia' : 'serif', fontSize: 25, fontWeight: '600' },
  featureGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 9 },
  featureCard: { width: '48%', minHeight: 116, padding: 13, borderWidth: 1, borderColor: COLORS.line, borderRadius: 16, backgroundColor: COLORS.white },
  featureCardSelected: { borderColor: COLORS.coral, backgroundColor: '#fff1e9' },
  featureIcon: { color: COLORS.coral, fontSize: 18 },
  featureCardTitle: { marginTop: 7, color: COLORS.ink, fontSize: 13, fontWeight: '700' },
  featureCardDetail: { marginTop: 4, color: COLORS.muted, fontSize: 10, lineHeight: 14 },
  featurePanel: { marginTop: 13, padding: 17, borderWidth: 1, borderColor: '#ecdcd1', borderRadius: 19, backgroundColor: COLORS.white, gap: 11 },
  setupHeader: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  setupProgress: { color: '#a63b35', fontSize: 13, fontWeight: '700' },
  setupLink: { minHeight: 44, justifyContent: 'center', alignSelf: 'flex-start', paddingHorizontal: 4 },
  setupTrack: { flexDirection: 'row', gap: 5 },
  setupSegment: { flex: 1, height: 4, borderRadius: 2, backgroundColor: '#eadbd0' },
  setupSegmentActive: { backgroundColor: '#bd4a42' },
  setupTitle: { marginTop: 6, color: COLORS.ink, fontFamily: Platform.OS === 'ios' ? 'Georgia' : 'serif', fontSize: 34, fontWeight: '600' },
  setupCopy: { color: '#69564e', fontSize: 14, lineHeight: 21 },
  rangeRow: { flexDirection: 'row', alignItems: 'center', gap: 9 },
  rangeInput: { flex: 1 },
  matchCard: { borderRadius: 20, padding: 14, gap: 10, borderWidth: 1, borderColor: COLORS.line, backgroundColor: '#fffaf5' },
  matchIdentity: { flexDirection: 'row', alignItems: 'center', gap: 9, minHeight: 52 },
  matchIdentityCopy: { flex: 1, minWidth: 0 },
  matchMonogram: { width: 46, height: 46, borderRadius: 23, backgroundColor: '#f2dfd5', alignItems: 'center', justifyContent: 'center' },
  matchInitial: { fontFamily: 'serif', fontSize: 24, color: '#673d3d' },
  matchActions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  personCard: { padding: 13, borderWidth: 1, borderColor: COLORS.line, borderRadius: 15, backgroundColor: '#fffaf6', gap: 8 },
  personName: { color: COLORS.ink, fontFamily: Platform.OS === 'ios' ? 'Georgia' : 'serif', fontSize: 19, fontWeight: '600' },
  personBio: { color: COLORS.ink, fontSize: 12, lineHeight: 18 },
  reflectionHistory: { marginTop: 8, gap: 7 },
  historyItem: { padding: 10, borderRadius: 12, backgroundColor: '#fff6f0' },
  historyTitle: { color: COLORS.ink, fontSize: 11, fontWeight: '700' },
  actionButton: { minHeight: 40, paddingHorizontal: 14, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: COLORS.line, borderRadius: 20, backgroundColor: COLORS.white },
  actionButtonPrimary: { flex: 1, borderColor: COLORS.coral, backgroundColor: COLORS.coral },
  panelTitle: { color: COLORS.ink, fontFamily: Platform.OS === 'ios' ? 'Georgia' : 'serif', fontSize: 21, fontWeight: '600' },
  panelCopy: { color: COLORS.muted, fontSize: 11, lineHeight: 16 },
  featureInput: { minHeight: 45, paddingHorizontal: 12, paddingVertical: 11, borderWidth: 1, borderColor: COLORS.line, borderRadius: 12, backgroundColor: '#fffaf6', color: COLORS.ink, fontSize: 12, lineHeight: 18 },
  featureMultiline: { minHeight: 88, textAlignVertical: 'top' },
  consentRow: { paddingVertical: 5, flexDirection: 'row', alignItems: 'flex-start', gap: 9 },
  consentBox: { width: 21, height: 21, borderWidth: 1, borderColor: COLORS.coral, borderRadius: 6, backgroundColor: '#fff1e9', color: COLORS.coral, textAlign: 'center', textAlignVertical: 'center', fontSize: 14, fontWeight: '700' },
  consentText: { flex: 1, color: COLORS.muted, fontSize: 10, lineHeight: 15 },
  vibeRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 7 },
  ratingRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  ratingChip: { flex: 1, minHeight: 38, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: COLORS.line, borderRadius: 19, backgroundColor: '#fffaf6' },
  vibeChip: { paddingHorizontal: 12, paddingVertical: 8, borderWidth: 1, borderColor: COLORS.line, borderRadius: 18, backgroundColor: '#fffaf6' },
  vibeChipSelected: { borderColor: COLORS.coral, backgroundColor: '#fff1e9' },
  vibeText: { color: COLORS.muted, fontSize: 10, fontWeight: '600' },
  vibeTextSelected: { color: '#a63b35' },
  resultCard: { padding: 13, borderRadius: 13, backgroundColor: '#fff5ee', color: COLORS.ink, fontSize: 12, lineHeight: 18 },
  aiPrivacyNote: { marginTop: 8, color: '#9a8980', fontSize: 9, lineHeight: 14, textAlign: 'center' },
  switchTrack: { minWidth: 40, paddingHorizontal: 5, paddingVertical: 5, overflow: 'hidden', borderRadius: 12, backgroundColor: '#f5e9e0', color: '#a63b35', fontSize: 9, fontWeight: '800', textAlign: 'center' },
  signedInAs: { marginTop: 20, color: '#9a8980', fontSize: 10, textAlign: 'center' },
});
