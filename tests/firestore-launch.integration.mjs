// Explicit opt-in: local emulator only. Never runs against a real project.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
const host=process.env.FIRESTORE_EMULATOR_HOST;
if(host!=='127.0.0.1:8187')throw new Error('This integration check requires the local Rilva emulator on port 8187.');
const project='demo-rilva-launch',base=`http://${host}/v1/projects/${project}/databases/(default)/documents`;
const name=path=>`projects/${project}/databases/(default)/documents/${path}`;
const token=uid=>{const now=Math.floor(Date.now()/1000),part=x=>Buffer.from(JSON.stringify(x)).toString('base64url');return `${part({alg:'none',typ:'JWT'})}.${part({iss:`https://securetoken.google.com/${project}`,aud:project,sub:uid,user_id:uid,email:`${uid}@example.test`,email_verified:true,auth_time:now,iat:now,exp:now+3600,firebase:{sign_in_provider:'custom'}})}.`;};
const request=(path,{uid='owner',method='GET',data}={})=>fetch(`${base}/${path}`,{method,headers:{authorization:`Bearer ${uid==='owner'?'owner':token(uid)}`,'content-type':'application/json'},...(data?{body:JSON.stringify(data)}:{})});
const fields=value=>({fields:Object.fromEntries(Object.entries(value).map(([k,v])=>[k,typeof v==='boolean'?{booleanValue:v}:{stringValue:v}]))});

test('Firestore rules compile and reject client role escalation and lifecycle changes',async()=>{
 const source=await readFile(new URL('../firestore.rules',import.meta.url),'utf8');
 const compiled=await fetch(`http://${host}/emulator/v1/projects/${project}:securityRules`,{method:'PUT',headers:{'content-type':'application/json'},body:JSON.stringify({rules:{files:[{name:'firestore.rules',content:source}]}})});
 assert.equal(compiled.status,200,await compiled.text());
 await request('staffRoles/alice',{method:'PATCH',data:fields({moderator:true})});
 for(const path of ['staffRoles/alice','accountStates/alice','accountDeletions/alice','moderationAudit/audit','memberReports/report']){
  assert.equal((await request(path,{uid:'alice'})).status,403,path);
  assert.equal((await request(path,{uid:'alice',method:'PATCH',data:fields({moderator:true})})).status,403,path);
 }
});
test('healthy members may edit their own account but frozen members cannot recreate private data',async()=>{
 await request('accountStates/alice',{method:'DELETE'});
 const commit=async uid=>fetch(`${base}:commit`,{method:'POST',headers:{authorization:`Bearer ${token(uid)}`,'content-type':'application/json'},body:JSON.stringify({writes:[{update:{name:name(`users/${uid}`),...fields({displayName:'Alice',email:`${uid}@example.test`})},updateTransforms:[{fieldPath:'updatedAt',setToServerValue:'REQUEST_TIME'}]}]})});
 const healthy=await commit('alice');assert.equal(healthy.status,200,await healthy.text());
 for(const state of ['suspended','deleting','deleted']){
  const seeded=await request('accountStates/alice',{method:'PATCH',data:fields({state})});assert.equal(seeded.status,200);
  assert.equal((await commit('alice')).status,403,state);
  assert.equal((await request('users/alice',{uid:'alice'})).status,403,state);
 }
 const unrelated=await commit('bob');assert.equal(unrelated.status,200,await unrelated.text());
});
test('real Firestore transactions unwrap guarded references and reject lifecycle changes',async()=>{
 const {Firestore}=await import('@google-cloud/firestore');
 const {accountDatabase}=await import('../netlify/functions/lib/account-access.mjs');
 const {requestAccountDeletion,processAccountDeletions}=await import('../netlify/functions/lib/account-deletion.mjs');
 const {FieldValue}=await import('firebase-admin/firestore');
 const db=new Firestore({projectId:project});
 try{
  await db.doc('accountStates/real_member').delete();
  const guarded=accountDatabase(db,'real_member');
  await guarded.doc('datingProfiles/real_member').set({name:'Member',discoveryEnabled:true});
  await guarded.runTransaction(async tx=>{const ref=guarded.doc('datingProfiles/real_member'),row=await tx.get(ref);tx.set(ref,{...row.data(),bio:'Transactional write'});});
  const now=Date.now();await requestAccountDeletion({db,FieldValue,user:{uid:'real_member',auth_time:Math.floor(now/1000)},data:{confirmation:'DELETE'},now:()=>now});
  await assert.rejects(guarded.doc('datingProfiles/real_member').set({discoveryEnabled:true}),{status:403});
  await db.doc('users/real_member/profile/identity').set({fullName:'Private name'});
  const auth={updateUser:async()=>{},revokeRefreshTokens:async()=>{},deleteUser:async()=>{}};
  for(let i=0;i<60 && (await db.doc('accountDeletions/real_member').get()).get('state')!=='complete';i++)await processAccountDeletions({db,auth,FieldValue});
  assert.equal((await db.doc('accountDeletions/real_member').get()).get('state'),'complete');
  assert.equal((await db.doc('users/real_member/profile/identity').get()).exists,false);
 }finally{await db.terminate();}
});
