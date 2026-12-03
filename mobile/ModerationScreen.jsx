import React, { useState } from 'react';
import { ActivityIndicator, Image, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { ScreenSheet } from './ScreenLayout';
export default function ModerationScreen({ call, onClose }) {
  const [rows,setRows]=useState([]),[report,setReport]=useState(null),[note,setNote]=useState(''),[image,setImage]=useState(''),[busy,setBusy]=useState(false),[message,setMessage]=useState('');
  async function run(job) { if(busy)return;setBusy(true);setMessage('');try{await job();}catch(e){setMessage(e.message || 'Review could not load.');}finally{setBusy(false);} }
  async function load(){const r=await call('listModerationReports',{status:'open'});setRows(r.data.reports);setReport(null);setImage('');setNote('');if(r.data.hasMore)setMessage('Showing 50 reports. Resolve these, then refresh for the next group.');}
  async function resolve(decision){await call('resolveModerationReport',{reportId:report.id,version:report.version,decision,note});await load();setMessage('Decision saved and audited.');}
  return <ScreenSheet onRequestClose={onClose} contentStyle={s.panel}>
    <TouchableOpacity onPress={onClose}><Text style={s.link}>Close staff review</Text></TouchableOpacity>
    <Text style={s.title}>Report review</Text><Text style={s.copy}>Private staff workspace. Evidence access and decisions are audited. Sign in again if your staff session is older than 15 minutes. Reports expire after 30 days; handle urgent child-safety reports first. This is not an emergency service.</Text>
    <TouchableOpacity disabled={busy} onPress={()=>run(load)}><Text style={s.link}>Refresh open reports</Text></TouchableOpacity>
    {busy?<ActivityIndicator/>:null}{message?<Text accessibilityLiveRegion="polite" style={s.copy}>{message}</Text>:null}
    {!report ? rows.map(row=><TouchableOpacity key={row.id} style={s.card} disabled={busy} onPress={()=>run(async()=>{const r=await call('getModerationReport',{reportId:row.id});setReport(r.data.report);setNote('');setImage('');})}><Text style={s.copy}>{row.reason}{row.hasPhoto?' · photo':''} · {row.createdAt?new Date(row.createdAt).toLocaleString():'Date unavailable'}</Text><Text style={s.link}>Review evidence</Text></TouchableOpacity>) : <View style={s.card}>
      <Text style={s.title}>{report.reason}</Text><Text selectable style={s.copy}>Target account: {report.targetUid}</Text><Text selectable style={s.copy}>{report.details || 'No additional details.'}</Text>
      {report.evidence.map((item,i)=><Text selectable key={item.id || i} style={s.copy}>{item.senderUid}: {item.text}</Text>)}
      {report.photoId?<TouchableOpacity disabled={busy} onPress={()=>run(async()=>{setImage((await call('getModerationPhoto',{reportId:report.id})).data.image);})}><Text style={s.link}>Load privately retained photo</Text></TouchableOpacity>:null}
      {image?<Image source={{uri:image}} resizeMode="contain" style={{width:'100%',height:320}} accessibilityLabel="Reported photo"/>:null}
      <TextInput style={s.input} value={note} onChangeText={setNote} editable={!busy} multiline maxLength={1000} placeholder="Decision reason (required)" accessibilityLabel="Staff decision reason"/>
      {['dismiss','suspend',...(report.photoId?['remove-photo']:[])].map(decision=><TouchableOpacity key={decision} disabled={busy || note.trim().length<5} onPress={()=>run(()=>resolve(decision))}><Text style={[s.link,(busy || note.trim().length<5)&&{opacity:.4}]}>{ {dismiss:'Dismiss report',suspend:'Suspend account','remove-photo':'Remove reported photo'}[decision]}</Text></TouchableOpacity>)}
    </View>}
  </ScreenSheet>;
}
const s=StyleSheet.create({panel:{paddingVertical:24,gap:14},title:{fontSize:26,color:'#34251f'},copy:{color:'#574740',fontSize:15,lineHeight:23},link:{color:'#a63b35',fontWeight:'700',paddingVertical:14},card:{padding:16,borderRadius:18,borderWidth:1,borderColor:'#eadbd0',gap:12},input:{padding:16,borderWidth:1,borderColor:'#d9c7bd',minHeight:100,textAlignVertical:'top',color:'#34251f'}});
