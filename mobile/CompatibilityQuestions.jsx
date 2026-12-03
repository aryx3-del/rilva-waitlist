import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { COMPATIBILITY_QUESTIONS } from './shared/compatibility.mjs';
export default function CompatibilityQuestions({ value, onChange, disabled }) {
  return <View style={s.container}>
    <Text accessibilityRole="header" style={s.title}>Your kind of connection</Text>
    <Text style={s.copy}>A few everyday preferences help us explain what you have in common. Each question is optional and your answers appear on your profile.</Text>
    {COMPATIBILITY_QUESTIONS.map(question => <View key={question.id} style={s.question}>
      <Text style={s.label}>{question.question}</Text>
      <View style={s.options}>{question.options.map(option => <Pressable key={option} accessibilityRole="radio"
        accessibilityState={{ checked: value[question.id] === option }} disabled={disabled}
        style={({ pressed }) => [s.option, value[question.id] === option && s.selected, (pressed || disabled) && s.dim]}
        onPress={() => onChange(current => { const next = { ...current }; if (next[question.id] === option) delete next[question.id]; else next[question.id] = option; return next; })}>
        <Text style={[s.optionText, value[question.id] === option && s.selectedText]}>{option}</Text>
      </Pressable>)}</View>
    </View>)}
  </View>;
}
const s = StyleSheet.create({
  container: { gap: 15 }, title: { fontFamily: 'serif', color: '#38241f', fontSize: 24 },
  copy: { color: '#6e5047', lineHeight: 21, fontSize: 14 }, question: { gap: 8 },
  label: { color: '#673d3d', fontSize: 14, fontWeight: '600' }, options: { flexDirection: 'row', flexWrap: 'wrap', gap: 7 },
  option: { minHeight: 44, padding: 11, justifyContent: 'center', borderRadius: 15, backgroundColor: '#fffaf5', borderWidth: 1, borderColor: '#decabe' },
  optionText: { color: '#673d3d', fontSize: 13 }, selected: { backgroundColor: '#673d3d', borderColor: '#673d3d' },
  selectedText: { color: '#fffaf5' }, dim: { opacity: 0.6 },
});
