import React, { useState, useRef } from 'react';
import { Text, TextInput, TouchableOpacity } from 'react-native';
import { ScreenSheet } from './ScreenLayout';

export default function RevealPanel({ matchId, name, round, call, update }) {
  const [open,setOpen] = useState(false);
  const [answer,setAnswer] = useState('');
  const [error,setError] = useState('');
  const [busy,setBusy] = useState(false);
  const lock = useRef(false);
  if (!round) return null;
  async function act(move) {
    if (lock.current) return;
    lock.current = true; setBusy(true); setError('');
    try {
      const result = await call('changeReveal', { matchId, version: round.version, move, ...(move === 'answer' ? {answer} : {}) });
      update(result.data); setAnswer('');
    } catch (e) { setError(e.message); }
    finally { lock.current = false; setBusy(false); }
  }
  const button = (label, press, disabled = false) => <TouchableOpacity accessibilityRole="button" disabled={disabled} onPress={press}><Text style={{paddingVertical:12,color:disabled?'#796b63':'#a63b35',fontWeight:'700'}}>{label}</Text></TouchableOpacity>;
  return <>{button(round.state === 'open' ? 'Open Reveal' : 'Rilva Reveal', () => setOpen(true))}
    <ScreenSheet visible={open} onRequestClose={() => setOpen(false)} contentStyle={{ paddingVertical: 24, gap: 16 }}>
      {button('Back to chat',()=>setOpen(false))}
      <Text style={{fontSize:30,fontFamily:'serif',color:'#34251f'}}>Rilva Reveal</Text>
      {round.state === 'new' ? <><Text>Invite {name} to answer one question with you. You’ll see each other’s answers once both are in.</Text>{button('Invite '+name,()=>act('invite'),busy)}</> : null}
      {round.state !== 'closed' && round.question ? <Text style={{fontSize:22,color:'#472c42'}}>{round.question}</Text> : null}
      {round.state === 'open' ? <>{round.myAnswer ? <Text>Your answer: {round.myAnswer}{'\n\n'}Waiting for {name}.</Text> : <><Text>Your answer stays hidden from {name} until you both answer.</Text><TextInput accessibilityLabel="Your Reveal answer" multiline maxLength={400} value={answer} onChangeText={setAnswer} placeholder="Your answer…" style={{padding:16,borderWidth:1,borderColor:'#beaba0',borderRadius:14}}/>{button('Submit my answer',()=>act('answer'),busy || !answer.trim())}</>}
      {button(round.myAnswer ? 'Withdraw & close Reveal' : 'Skip & close Reveal',()=>act('withdraw'),busy)}</> : null}
      {round.state === 'revealed' ? <><Text>You: {round.myAnswer}</Text><Text>{name}: {round.otherAnswer}</Text>{button('Start the next question',()=>act('invite'),busy)}</> : null}
      {round.state === 'closed' ? <Text>This Reveal was skipped. Its answers have been cleared.</Text> : null}
      {error ? <Text accessibilityLiveRegion="polite">{error}</Text> : null}
    </ScreenSheet></>;
}
