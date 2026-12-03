import React from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { PROFILE_PROMPTS, PROFILE_PROMPT_LIMIT, PROFILE_ANSWER_LIMIT, publicProfilePrompts } from './shared/profile-prompts.mjs';

export function PromptEditor({ value, onChange, disabled }) {
  function toggle(id) {
    onChange(current => {
      if (current.some(prompt => prompt.id === id)) return current.filter(prompt => prompt.id !== id);
      if (current.length === PROFILE_PROMPT_LIMIT) return current;
      return [...current, { id, answer: '' }];
    });
  }

  return <View style={s.section}>
    <Text accessibilityRole="header" style={s.heading}>A little more you</Text>
    <Text style={s.copy}>Choose up to three questions. Your answers appear on your published profile.</Text>
    {value.map(prompt => <View key={prompt.id} style={s.editor}>
      <View style={s.row}>
        <Text style={[s.question, s.flex]}>{PROFILE_PROMPTS.find(option => option.id === prompt.id)?.question}</Text>
        <Pressable accessibilityRole="button" accessibilityLabel={`Remove ${PROFILE_PROMPTS.find(option => option.id === prompt.id)?.question}`}
          disabled={disabled} style={s.remove} onPress={() => toggle(prompt.id)}><Text style={s.link}>Remove</Text></Pressable>
      </View>
      <TextInput accessibilityLabel={`Your answer to ${PROFILE_PROMPTS.find(option => option.id === prompt.id)?.question}`}
        editable={!disabled} value={prompt.answer} multiline maxLength={PROFILE_ANSWER_LIMIT} textAlignVertical="top"
        placeholder="A small detail, in your own words…" placeholderTextColor="#80675f" style={s.input}
        onChangeText={answer => onChange(current => current.map(row => row.id === prompt.id ? { ...row, answer } : row))} />
      <Text style={s.count}>{prompt.answer.length}/{PROFILE_ANSWER_LIMIT}</Text>
    </View>)}
    {value.length < PROFILE_PROMPT_LIMIT && <View style={s.choices}>
      {PROFILE_PROMPTS.filter(option => !value.some(prompt => prompt.id === option.id)).map(option => <Pressable key={option.id}
        accessibilityRole="button" accessibilityLabel={`Add prompt ${option.question}`} disabled={disabled}
        style={({ pressed }) => [s.choice, (pressed || disabled) && s.dimmed]} onPress={() => toggle(option.id)}>
        <Text style={s.choiceText}>{option.question}</Text><Text accessible={false} style={s.plus}>+</Text>
      </Pressable>)}
    </View>}
    {!!value.length && <Text style={s.note}>An answer selected in a Signal is kept as context if you both match.</Text>}
  </View>;
}

export function PromptCards({ prompts, onSignal, disabled, own }) {
  const answers = publicProfilePrompts(prompts);
  if (!answers.length) return null;
  return <View style={s.section}>
    <Text accessibilityRole="header" style={s.heading}>{own ? 'In your own words' : 'In their own words'}</Text>
    {answers.map(prompt => <View key={prompt.id} style={s.answerCard}>
      <Text style={s.question}>{prompt.question}</Text>
      <Text style={s.answer}>{prompt.answer}</Text>
      {onSignal && <Pressable accessibilityRole="button" accessibilityLabel={`Send a Signal about ${prompt.question}`}
        disabled={disabled} onPress={() => onSignal(prompt)} style={({ pressed }) => [s.signal, (pressed || disabled) && s.dimmed]}>
        <Text style={s.link}>Send a Signal about this</Text><Text accessible={false} style={s.arrow}>↗</Text>
      </Pressable>}
    </View>)}
  </View>;
}

export function PromptSignalContext({ signals, viewerUid, otherName, onDraft }) {
  if (!signals.length) return null;
  return <View style={s.section}>
    {signals.map(signal => <View key={signal.senderUid} style={s.context}>
      <Text style={s.contextLabel}>{signal.senderUid === viewerUid ? 'Your Signal started here' : `${otherName || 'Your match'} noticed your answer`}</Text>
      <Text style={s.question}>{signal.question}</Text>
      <Text style={s.contextAnswer}>{signal.answer}</Text>
      {onDraft && <Pressable accessibilityRole="button" style={s.signal} onPress={() => onDraft(signal)}>
        <Text style={s.link}>Start from this answer</Text><Text accessible={false} style={s.arrow}>↗</Text>
      </Pressable>}
    </View>)}
  </View>;
}

const s = StyleSheet.create({
  section: { gap: 12 },
  heading: { color: '#38241f', fontFamily: 'serif', fontSize: 24 },
  copy: { color: '#6e5047', fontSize: 14, lineHeight: 21 },
  note: { color: '#6e5047', fontSize: 12, lineHeight: 18 },
  editor: { padding: 15, gap: 9, backgroundColor: '#fffaf5', borderRadius: 19, borderWidth: 1, borderColor: '#ddc9bf' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  flex: { flex: 1 },
  question: { color: '#84423d', fontWeight: '600', fontSize: 14, lineHeight: 21 },
  remove: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 6 },
  link: { color: '#923b36', fontSize: 13, fontWeight: '700', flexShrink: 1 },
  input: { minHeight: 97, color: '#38241f', fontFamily: 'serif', fontSize: 22, lineHeight: 30, padding: 10, borderRadius: 12, backgroundColor: '#f8eee7' },
  count: { textAlign: 'right', color: '#755d53', fontSize: 12 },
  choices: { gap: 7 },
  choice: { minHeight: 48, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, paddingVertical: 10, paddingHorizontal: 13, borderWidth: 1, borderColor: '#ddc9bf', borderRadius: 14 },
  choiceText: { flex: 1, color: '#673d3d', fontSize: 14, lineHeight: 20 },
  plus: { color: '#a8443a', fontSize: 24 },
  answerCard: { padding: 19, gap: 14, borderRadius: 20, backgroundColor: '#f6e7dc', borderWidth: 1, borderColor: '#e9c9b8' },
  answer: { fontFamily: 'serif', fontSize: 26, lineHeight: 35, color: '#38241f' },
  signal: { minHeight: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, borderTopWidth: 1, borderColor: '#e5cbbd', paddingTop: 7 },
  arrow: { color: '#923b36', fontSize: 21 },
  dimmed: { opacity: 0.5 },
  context: { padding: 15, gap: 9, borderRadius: 17, borderWidth: 1, borderColor: '#dfc4b5', backgroundColor: '#f7e9de' },
  contextLabel: { color: '#674452', fontSize: 12, fontWeight: '700' },
  contextAnswer: { fontFamily: 'serif', color: '#38241f', fontSize: 22, lineHeight: 30 },
});
