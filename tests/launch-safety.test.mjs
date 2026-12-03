import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { testStore } from './helpers/store.mjs';
import { createHandler } from '../netlify/functions/rilva-api.mjs';
import { createHandler as aiHandler } from '../netlify/functions/rilva-ai.mjs';
import { requestAccountDeletion, processAccountDeletions, expireSafetyRecords, pruneTree } from '../netlify/functions/lib/account-deletion.mjs';
import { handleModeration } from '../netlify/functions/lib/moderation.mjs';
import { accountDatabase } from '../netlify/functions/lib/account-access.mjs';
import { member } from '../netlify/functions/lib/chat.mjs';
import { authorizePhoto } from '../netlify/functions/lib/photos.mjs';
import { deliverNotification } from '../netlify/functions/lib/notifications.mjs';
const time=1_000_000, now=()=>time, id='a'.repeat(64), matchId='b'.repeat(40), photoId='c'.repeat(32);
const user={uid:'alice',email_verified:true,auth_time:time/1000};
const report={reporterUid:'bob',targetUid:'alice',reason:'harassment',details:'Please review',evidence:[{senderUid:'alice',text:'Report evidence'}],status:'open',createdAt:new Date(time)};
function fixture(){const f=testStore([[`memberReports/${id}`,report],['staffRoles/staff',{moderator:true}],['datingProfiles/alice',{name:'Alice',discoveryEnabled:true}],['datingProfiles/bob',{name:'Bob',discoveryEnabled:true}]]);return {...f,now};}
const review=(f,action,data={},extra={})=>handleModeration({...f,action,data,user:{...user,uid:'staff'},...extra});
const remove=f=>requestAccountDeletion({...f,user,data:{confirmation:'DELETE'}});

test('ordinary members, client-supplied roles, disabled staff and stale staff sessions cannot read reports',async()=>{
 const f=fixture();
 for(const person of [{...user,moderator:true},{...user,uid:'staff',auth_time:0},{...user,uid:'staff',email_verified:false}]) await assert.rejects(review(f,'listModerationReports',{}, {user:person}),e=>[401,403].includes(e.status));
 f.records.set('staffRoles/staff',{moderator:true,disabled:true}); await assert.rejects(review(f,'getModerationReport',{reportId:id}),{status:403});
 assert.equal([...f.records.keys()].some(k=>k.startsWith('moderationAudit/')),false);
});
test('staff summaries minimize data, evidence reads are audited, decisions reject stale versions',async()=>{
 const f=fixture();const rows=await review(f,'listModerationReports');assert.equal(rows.reports.length,1);assert.equal(rows.reports[0].details,undefined);assert.equal(rows.reports[0].reporterUid,undefined);
 const detail=await review(f,'getModerationReport',{reportId:id});assert.equal(detail.report.evidence.length,1);assert.equal(detail.report.reporterUid,undefined);
 assert.equal([...f.records.keys()].filter(k=>k.startsWith('moderationAudit/')).length,1);
 await review(f,'resolveModerationReport',{reportId:id,version:0,decision:'suspend',note:'Confirmed harassment'});
 assert.equal(f.records.get('accountStates/alice').state,'suspended');assert.equal(f.records.get('datingProfiles/alice').discoveryEnabled,false);
 await assert.rejects(review(f,'resolveModerationReport',{reportId:id,version:0,decision:'dismiss',note:'Changed mind'}),{status:409});
});
test('photo review never returns object paths and photo removal revokes album access with cleanup queued',async()=>{
 const f=fixture(),bytes=Buffer.from('private image'),path=`alice/${photoId}-${'d'.repeat(32)}.jpg`;
 const photo={id:photoId,path,attempt:'d'.repeat(32),sha256:createHash('sha256').update(bytes).digest('hex'),status:'active'};
 f.records.set(`memberReports/${id}`,{...report,photoId,photo});f.records.set(`photoHolds/${photoId}`,{path,retainUntil:time+1000});f.records.set('photoProfiles/alice',{photos:[photo],version:1});
 const image=await review(f,'getModerationPhoto',{reportId:id},{storageFactory:()=>({get:async()=>bytes})});assert.match(image.image,/^data:image\/jpeg;base64,/);assert.doesNotMatch(JSON.stringify(image),/alice\//);
 await review(f,'resolveModerationReport',{reportId:id,version:0,decision:'remove-photo',note:'Violates community rules'});
 assert.equal(f.records.get('photoProfiles/alice').photos.length,0);assert.equal([...f.records.keys()].some(k=>k.startsWith('photoCleanup/')),true);
});
test('account deletion requires fresh ownership proof, explicit confirmation and derives owner only from token',async()=>{
 const f=fixture();await assert.rejects(requestAccountDeletion({...f,user:{...user,auth_time:0},data:{confirmation:'DELETE'}}),{status:401});
 await assert.rejects(requestAccountDeletion({...f,user,data:{confirmation:'yes'}}),{status:400});
 await requestAccountDeletion({...f,user,data:{confirmation:'DELETE',uid:'bob'}});
 assert.equal(f.records.get('accountStates/alice').state,'deleting');assert.equal(f.records.has('accountStates/bob'),false);
 assert.equal(f.records.get('datingProfiles/alice').discoveryEnabled,false);
 assert.deepEqual(await remove(f),{accepted:true,status:'pending'});
});
test('suspension and deletion block API writes, conversations, photo access and pending push delivery',async()=>{
 for(const state of ['suspended','deleting','deleted']){
 const f=fixture();f.records.set('accountStates/alice',{state});f.records.set(`matches/${matchId}`,{state:'active',memberUids:['alice','bob']});
 await assert.rejects(accountDatabase(f.db,'alice').doc('datingProfiles/alice').set({discoveryEnabled:true}),{status:403});
 await assert.rejects(f.db.runTransaction(tx=>member(tx,f.db,matchId,'bob')),{status:403});
 await assert.rejects(authorizePhoto({db:f.db,uid:'bob',owner:'alice',photoId}),{status:403});
 const handler=createHandler({now,firebaseFactory:async()=>({...f,auth:{verifyIdToken:async()=>user}})});
 const response=await handler(new Request('https://example.test',{method:'POST',headers:{authorization:'Bearer token','content-type':'application/json'},body:JSON.stringify({action:'getMyDatingProfile'})}));assert.equal(response.status,403);
 f.records.set('notificationEvents/queued',{state:'pending',retryAt:0,leaseUntil:0,createdAt:time,matchId,recipient:'bob'});
 let sent=false;await deliverNotification({...f,eventId:'queued',env:{RILVA_PUSH_ENABLED:'true'},fetchImpl:async()=>{sent=true;}});assert.equal(sent,false);assert.equal(f.records.get('notificationEvents/queued').state,'cancelled');
 }
});
test('deletion cleanup resumes through nested history, pending uploads, private records and Auth deletion',async()=>{
 const f=fixture(),calls=[];f.records.set(`matches/${matchId}`,{memberUids:['alice','bob'],state:'active'});
 for(let i=0;i<75;i++)f.records.set(`matches/${matchId}/messages/message_${i}`,{text:'private',senderUid:'alice'});
 f.records.set(`matches/${matchId}/datePlans/current`,{note:'private'});f.records.set('users/alice/dateReflections/note',{text:'private'});f.records.set('users/alice/profile/identity',{fullName:'Alice'});
 f.records.set('pushDevices/device',{uid:'alice',token:'private'});f.records.set('featureRate/alice_test',{uid:'alice',count:1});f.records.set('featureRate/bob_test',{count:2});f.records.set('featureRate/alice_other_test',{uid:'alice_other',count:3});
 f.records.set('photoUploads/upload',{uid:'alice',id:photoId,path:`alice/${photoId}-${'d'.repeat(32)}.jpg`});f.records.set('clearRaw/check',{uid:'alice',encrypted:'private'});
 const auth={updateUser:async uid=>calls.push(['disabled',uid]),revokeRefreshTokens:async uid=>calls.push(['revoked',uid]),deleteUser:async uid=>calls.push(['deleted',uid])};await remove(f);
 for(let i=0;i<80 && f.records.get('accountDeletions/alice').state!=='complete';i++)await processAccountDeletions({...f,auth});
 assert.equal(f.records.get('accountDeletions/alice').state,'complete');assert.equal(f.records.get('accountStates/alice').state,'deleted');
 assert.equal([...f.records.keys()].some(k=>k.startsWith('users/alice/')||k.startsWith(`matches/${matchId}`)||k==='clearRaw/check'||k==='pushDevices/device'||k==='featureRate/alice_test'),false);
 assert.equal(f.records.has('featureRate/bob_test'),true);assert.equal(f.records.has('featureRate/alice_other_test'),true);assert.equal(f.records.has('datingProfiles/bob'),true);assert.equal(f.records.has(`memberReports/${id}`),true);assert.equal(f.records.has('photoCleanup/upload'),true);
 assert.deepEqual(calls.at(-1),['deleted','alice']);
 await expireSafetyRecords({...f,now:()=>time+91*86400000});assert.equal(f.records.has(`memberReports/${id}`),false);
});
test('cleanup failures leave account frozen and retry later without falsely marking complete',async()=>{
 const f=fixture();await remove(f);const auth={updateUser:async()=>{throw Object.assign(new Error('sensitive internal details'),{code:'auth/unavailable'});}};
 await processAccountDeletions({...f,auth});assert.equal(f.records.get('accountDeletions/alice').state,'pending');assert.equal(f.records.get('accountStates/alice').state,'deleting');assert.ok(f.records.get('accountDeletions/alice').retryAt>time);
});
test('nested deletion is bounded and traverses subcollections whose parent does not exist',async()=>{
 const f=fixture();for(let i=0;i<80;i++)f.records.set(`users/alice/notes/n${i}`,{text:'private'});
 assert.equal(await pruneTree(f.db,f.db.doc('users/alice')),false);assert.ok([...f.records.keys()].filter(k=>k.startsWith('users/alice/')).length>=30);
 assert.equal(await pruneTree(f.db,f.db.doc('users/alice')),true);assert.equal([...f.records.keys()].some(k=>k.startsWith('users/alice/')),false);
});
test('AI lifecycle and durable daily quota stop requests before Groq, across handler instances',async()=>{
 const f=fixture();let calls=0;const options={env:{FIREBASE_WEB_API_KEY:'public',GROQ_API_KEY:'secret'},now,firebaseFactory:async()=>({...f,auth:{verifyIdToken:async()=>user},Timestamp:{fromMillis:f.stamp}}),fetchImpl:async url=>{if(url.includes('identitytoolkit'))return Response.json({users:[{localId:'alice',emailVerified:true}]});calls++;return Response.json({choices:[{message:{content:'Hi'}}]});}};
 const request=()=>new Request('https://example.test',{method:'POST',headers:{authorization:'Bearer token','content-type':'application/json'},body:JSON.stringify({messages:[{role:'user',content:'hi'}]})});
 f.records.set('accountStates/alice',{state:'suspended'});assert.equal((await aiHandler(options)(request())).status,403);assert.equal(calls,0);
 f.records.delete('accountStates/alice');f.records.set('featureRate/alice_ai-daily',{day:Math.floor(time/86400000),count:39});
 assert.equal((await aiHandler(options)(request())).status,200);assert.equal((await aiHandler(options)(request())).status,429);assert.equal(calls,1);
});
