import React, { useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import RilvaLoading from './RilvaLoading';

const questions = [
  'How do Signals work?',
  'Help me start a conversation',
  'Suggest a low-pressure first date',
];

function Action({ children, onPress, disabled, primary }) {
  return <Pressable accessibilityRole="button" disabled={disabled} onPress={onPress}
    style={[styles.button, primary && styles.primary, disabled && styles.disabled]}>
    <Text style={primary ? styles.primaryText : styles.buttonText}>{children}</Text>
  </Pressable>;
}

export function ProfileBioHelp({ askAI, onApply }) {
  const [open, setOpen] = useState(false);
  const [ideas, setIdeas] = useState('');
  const [draft, setDraft] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const request = useRef(false);

  async function generate() {
    const context = ideas.trim();
    if (!context || request.current) return;
    request.current = true;
    setBusy(true); setError(''); setDraft('');
    try {
      const reply = await askAI('Write one first-person Rilva dating bio of at most 350 characters. Return only the bio. Use only the details the member typed, and do not invent facts. Member’s notes: ' + context);
      setDraft(reply.trim().slice(0, 500));
    } catch (failure) {
      setError(failure.message || 'Could not draft a bio. You can still write one yourself.');
    } finally { request.current = false; setBusy(false); }
  }

  return <View style={styles.panel}>
    <Action disabled={busy} onPress={() => setOpen(value => !value)}>{open ? 'Close bio helper' : '✦ Get bio ideas with Rilva AI'}</Action>
    {open && <>
      <Text style={styles.copy}>Add a few things you’d like your bio to say. Drafting sends only these notes to Groq. Leave out private details.</Text>
      <TextInput accessibilityLabel="Notes for Rilva AI" placeholder="I like early coffee, live music and slow Sundays…" placeholderTextColor="#78675d"
        style={styles.input} value={ideas} onChangeText={setIdeas} editable={!busy} multiline maxLength={600} />
      {busy ? <RilvaLoading compact label="Drafting your bio…" />
        : <Action primary disabled={!ideas.trim()} onPress={generate}>Draft with Rilva AI</Action>}
      {error ? <Text accessibilityLiveRegion="polite" style={styles.error}>{error}</Text> : null}
      {draft ? <View style={styles.reply}>
        <Text selectable style={styles.message}>{draft}</Text>
        <Action onPress={() => { onApply(draft); setOpen(false); }}>Use this draft</Action>
      </View> : null}
    </>}
  </View>;
}

export default function RilvaAssistant({ askAI }) {
  const [messages, setMessages] = useState([]);
  const [draft, setDraft] = useState('');
  const [consent, setConsent] = useState(false);
  const [guide, setGuide] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const request = useRef(false);

  async function send() {
    const content = draft.trim();
    if (!content || !consent || request.current) return;
    request.current = true;
    const next = { role: 'user', content };
    let context = messages.slice(-8);
    while (context.reduce((length, message) => length + message.content.length, content.length) > 10000) {
      context = context.slice(2);
    }
    setBusy(true); setError('');
    try {
      const reply = (await askAI([...context, next])).trim();
      setMessages(previous => [...previous.slice(-14), next, { role: 'assistant', content: reply.slice(0, 2000) }]);
      setDraft('');
    } catch (failure) {
      setError(failure.message || 'Rilva AI could not connect. Try again or open the App guide.');
    } finally { request.current = false; setBusy(false); }
  }

  return <View style={styles.screen}>
    <View style={styles.panel}>
      <Text style={styles.heading}>A little help finding your words.</Text>
      <Text style={styles.copy}>Ask about Rilva, work on a message, or plan a date. You choose what to share.</Text>
      <View style={styles.choices}>{questions.map(question => <Action key={question} disabled={busy} onPress={() => setDraft(question)}>{question}</Action>)}</View>
      <View style={styles.choices}>
        <Action onPress={() => setGuide(value => !value)}>{guide ? 'Hide App guide' : 'App guide'}</Action>
        {messages.length > 0 && <Action disabled={busy} onPress={() => { setMessages([]); setDraft(''); setError(''); setConsent(false); }}>Start a new chat</Action>}
      </View>
      {guide && <View style={styles.reply}>
        <Text style={styles.message}>A Signal tells someone you’d like to connect. If they send one back, you can chat.</Text>
        <Text style={styles.message}>Open Me to edit your profile. In a matched chat, Shared space holds your date plans and activities.</Text>
      </View>}
    </View>
    {messages.map((message, index) => <View key={index} style={[styles.reply, message.role === 'user' && styles.userReply]}>
      <Text style={styles.speaker}>{message.role === 'user' ? 'You' : 'Rilva AI'}</Text><Text selectable style={styles.message}>{message.content}</Text>
    </View>)}
    {busy ? <RilvaLoading compact label="Rilva AI is thinking…" style={styles.thinking} /> : null}
    <View style={styles.panel}>
      <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: consent }} disabled={busy} onPress={() => setConsent(value => !value)} style={styles.consent}>
        <Text style={styles.copy}>{consent ? '☑' : '☐'} Send this chat to Groq for live replies. Leave out passwords, identity documents, and private details.</Text>
      </Pressable>
      <TextInput accessibilityLabel="Message to Rilva AI" placeholder="Ask Rilva AI…" placeholderTextColor="#78675d" style={styles.input}
        value={draft} onChangeText={setDraft} editable={!busy} multiline maxLength={2000} />
      <Action primary disabled={busy || !draft.trim() || !consent} onPress={send}>Send to Rilva AI</Action>
      {error ? <Text accessibilityLiveRegion="polite" style={styles.error}>{error}</Text> : null}
      <Text style={styles.copy}>AI replies can be wrong. This conversation clears when you leave this screen.</Text>
    </View>
  </View>;
}

const styles = StyleSheet.create({
  screen: { gap: 12 },
  panel: { gap: 10, padding: 14, borderWidth: 1, borderColor: '#e6d3c7', borderRadius: 17, backgroundColor: '#fff9f3' },
  heading: { color: '#34251f', fontFamily: 'serif', fontSize: 25, fontWeight: '600' },
  copy: { color: '#69564e', fontSize: 13, lineHeight: 19 },
  choices: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  button: { justifyContent: 'center', minHeight: 44, paddingVertical: 8, paddingHorizontal: 12, borderWidth: 1, borderColor: '#e3cfc3', borderRadius: 18, alignItems: 'center' },
  buttonText: { color: '#743f3d', fontSize: 13, fontWeight: '700', textAlign: 'center' },
  primary: { backgroundColor: '#a63b35', borderColor: '#a63b35' },
  primaryText: { color: '#fffaf6', fontSize: 14, fontWeight: '700' },
  disabled: { opacity: 0.55 },
  input: { minHeight: 70, borderWidth: 1, borderColor: '#dec7ba', borderRadius: 12, padding: 11, fontSize: 15, color: '#34251f', textAlignVertical: 'top', backgroundColor: '#fffdfa' },
  reply: { alignSelf: 'flex-start', maxWidth: '95%', padding: 12, gap: 6, borderRadius: 14, backgroundColor: '#f6e9df' },
  thinking: { alignSelf: 'flex-start', padding: 12, borderRadius: 14, backgroundColor: '#f6e9df' },
  userReply: { alignSelf: 'flex-end', backgroundColor: '#f6e1df' },
  speaker: { color: '#83463f', fontSize: 12, fontWeight: '700' },
  message: { color: '#34251f', fontSize: 15, lineHeight: 22 },
  consent: { minHeight: 44, justifyContent: 'center' },
  error: { color: '#942f32', fontSize: 13, lineHeight: 19 },
});
