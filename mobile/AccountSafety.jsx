import React, { useState } from 'react';
import { ActivityIndicator, Alert, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { ScreenSheet } from './ScreenLayout';
export default function AccountSafety({ onDelete, onModeration, moderator }) {
  const [open, setOpen] = useState(false), [password, setPassword] = useState(''), [confirmation, setConfirmation] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState('');
  async function remove() {
    if (busy || confirmation !== 'DELETE' || !password) return;
    setBusy(true); setError('');
    try { await onDelete(password); setOpen(false); setPassword(''); setConfirmation(''); Alert.alert('Deletion requested', 'Your account is hidden and access is stopped. Background cleanup removes your profile, photos, matches and messages. Reported safety evidence may remain privately for up to 30 days.'); }
    catch (e) { setError(e.message || 'Deletion could not be requested. Try again.'); }
    finally { setBusy(false); }
  }
  return <View style={s.panel}>
    <Text style={s.title}>Your account, your choices.</Text>
    <Text style={s.copy}>Meet in public, keep money and identity documents private, and use Report or Block if something feels wrong. Rilva does not verify someone’s safety.</Text>
    {moderator ? <TouchableOpacity onPress={onModeration}><Text style={s.link}>Staff report review</Text></TouchableOpacity> : null}
    <TouchableOpacity onPress={() => { setError(''); setPassword(''); setConfirmation(''); setOpen(true); }}><Text style={s.link}>Delete my account</Text></TouchableOpacity>
    <ScreenSheet visible={open} onRequestClose={() => { if (!busy) { setPassword(''); setOpen(false); } }} contentStyle={s.panel}>
      <Text style={s.title}>Delete your Rilva account?</Text>
      <Text style={s.copy}>This cannot be undone. Your profile is hidden immediately. Your login, profile, photos, reflections, matches and conversation history will be removed by background cleanup. Reported safety evidence is kept privately for up to 30 days. Messages or photos already saved by other people cannot be recalled.</Text>
      <Text style={s.copy}>Enter your password to confirm it is you, then type DELETE. If you forgot your password, cancel and use password reset on the sign-in screen.</Text>
      <TextInput style={s.input} accessibilityLabel="Account password" value={password} onChangeText={setPassword} secureTextEntry autoCapitalize="none" autoComplete="current-password" placeholder="Password" editable={!busy}/>
      <TextInput style={s.input} accessibilityLabel="Type DELETE" value={confirmation} onChangeText={setConfirmation} autoCapitalize="characters" placeholder="DELETE" editable={!busy}/>
      {error ? <Text accessibilityLiveRegion="polite" style={s.error}>{error}</Text> : null}
      <TouchableOpacity disabled={busy || confirmation !== 'DELETE' || !password} style={[s.button, (busy || confirmation !== 'DELETE' || !password) && { opacity: 0.4 }]} onPress={remove}>{busy ? <ActivityIndicator color="#fff"/> : <Text style={s.white}>Permanently delete my account</Text>}</TouchableOpacity>
      <TouchableOpacity disabled={busy} onPress={() => { setPassword(''); setOpen(false); }}><Text style={s.link}>Keep my account</Text></TouchableOpacity>
    </ScreenSheet>
  </View>;
}
const s = StyleSheet.create({ panel:{padding:22,gap:14},title:{fontSize:25,color:'#34251f',fontFamily:'serif'},copy:{fontSize:15,lineHeight:23,color:'#574740'},link:{paddingVertical:12,color:'#a63b35',fontWeight:'700'},input:{borderWidth:1,borderColor:'#d9c7bd',padding:16,borderRadius:14,color:'#34251f'},error:{color:'#a63b35'},button:{padding:18,borderRadius:25,backgroundColor:'#a63b35',alignItems:'center'},white:{color:'#fff',fontWeight:'700'} });
