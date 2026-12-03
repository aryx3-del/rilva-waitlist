import test from 'node:test';
import assert from 'node:assert/strict';
import { testStore } from './helpers/store.mjs';
import { handleChat } from '../netlify/functions/lib/chat.mjs';
import { handleVoice, validateRecording } from '../netlify/functions/lib/voice.mjs';
import { MAX_VOICE_BYTES } from '../shared/chat-content.mjs';
import { validateCompatibility, connectionSignals } from '../shared/compatibility.mjs';
const id = 'a'.repeat(40), root = `matches/${id}`;
function fixture() {
 const store = testStore([[root,{ state:'active',memberUids:['alice','bob'] }]]);
 const call = (uid,action,data={}) => (['sendVoiceMessage','getVoiceMessage'].includes(action) ? handleVoice : handleChat)({ ...store, uid,action,data:{matchId:id,...data},rate:async()=>{} });
 return {...store,call};
}
function recording(seconds=2, handler='soun') {
 const box=(type,data)=>{const b=Buffer.alloc(8);b.writeUInt32BE(data.length+8);b.write(type,4);return Buffer.concat([b,data]);};
 const timing=Buffer.alloc(24);timing.writeUInt32BE(1000,12);timing.writeUInt32BE(seconds*1000,16);
 const type=Buffer.alloc(24);type.write(handler,8);
 return Buffer.concat([box('ftyp',Buffer.from('M4A \0\0\0\0isom')),box('moov',box('trak',box('mdia',Buffer.concat([box('mdhd',timing),box('hdlr',type)])))),box('mdat',Buffer.alloc(200))]).toString('base64');
}
test('quoted replies use server content and retries cannot change the quote',async()=>{
 const f=fixture();const first=await f.call('alice','sendMessage',{clientId:'original_message_123',text:'Coffee Saturday?'});
 const reply=await f.call('bob','sendMessage',{clientId:'quoted_message_123',text:'Sounds good.',replyTo:first.id,reply:{text:'Forged'}});
 assert.deepEqual(reply.reply,{id:first.id,senderUid:'alice',text:'Coffee Saturday?'});
 assert.equal((await f.call('alice','listMessages')).messages[1].reply.text,'Coffee Saturday?');
 await assert.rejects(f.call('bob','sendMessage',{clientId:'quoted_message_123',text:'Sounds good.'}),{status:409});
 await assert.rejects(f.call('bob','sendMessage',{clientId:'quoted_message_456',text:'Hello',replyTo:'missing_message'}),{status:404});
});
test('reactions are owned by the caller, sync without new messages, and respect blocking',async()=>{
 const f=fixture();const message=await f.call('alice','sendMessage',{clientId:'original_message_123',text:'Hi'});
 await f.call('alice','reactToMessage',{messageId:message.id,emoji:'♥',uid:'bob'});
 await f.call('bob','reactToMessage',{messageId:message.id,emoji:'😊'});
 const page=await f.call('alice','listMessages',{after:1,reactionAfter:0});
 assert.equal(page.messages.length,0);assert.equal(page.reactionUpdates[0].reactions.alice,'♥');assert.equal(page.reactionUpdates[0].reactions.bob,'😊');
 assert.equal(page.nextReactionVersion,2);
 await f.call('alice','reactToMessage',{messageId:message.id,emoji:null});
 assert.deepEqual((await f.call('alice','listMessages')).messages[0].reactions,{bob:'😊'});
 await assert.rejects(f.call('bob','reactToMessage',{messageId:message.id,emoji:'bad'}),{status:400});
 await assert.rejects(f.call('stranger','reactToMessage',{messageId:message.id,emoji:'♥'}),{status:403});
 f.records.set('users/bob/blocks/alice',{});
 await assert.rejects(f.call('alice','reactToMessage',{messageId:message.id,emoji:'♥'}),{status:403});
});
test('voice notes commit audio and messages together, hide audio from lists, and retry idempotently',async()=>{
 const f=fixture(),data={clientId:'voice_message_12345',base64:recording()};
 const first=await f.call('alice','sendVoiceMessage',data),retry=await f.call('alice','sendVoiceMessage',data);
 assert.equal(first.id,retry.id);assert.equal(f.records.get(root).messageCount,1);
 const page=await f.call('bob','listMessages');assert.equal(page.messages[0].kind,'voice');assert.equal(page.messages[0].base64,undefined);
 assert.equal((await f.call('bob','getVoiceMessage',{messageId:first.id})).base64,data.base64);
 await assert.rejects(f.call('alice','sendVoiceMessage',{...data,base64:recording(3)}),{status:409});
 await assert.rejects(f.call('stranger','getVoiceMessage',{messageId:first.id}),{status:403});
 f.records.set('users/alice/blocks/bob',{});
 await assert.rejects(f.call('bob','getVoiceMessage',{messageId:first.id}),{status:403});
});
test('voice validation rejects video, malformed boxes, excessive duration and oversized bytes',()=>{
 assert.equal(validateRecording(recording(30)).duration,30);
 for(const input of ['hello',recording(32),recording(2,'vide'),Buffer.alloc(MAX_VOICE_BYTES+1).toString('base64')])assert.throws(()=>validateRecording(input),{status:400});
});
test('connection preferences allow skipping and return explainable shared answers',()=>{
 assert.equal(validateCompatibility(undefined),'');assert.equal(validateCompatibility({}),'');
 assert.ok(validateCompatibility({ weekend:'Invented' }));assert.ok(validateCompatibility({ secret:'Hidden' }));assert.ok(validateCompatibility([]));
 const signal=connectionSignals({weekend:'A quiet reset',plans:'A bit of both'},{weekend:'A quiet reset',plans:'A plan in advance'});
 assert.equal(signal.answeredTogether,2);assert.equal(signal.shared.length,1);assert.equal(signal.shared[0].answer,'A quiet reset');
});
