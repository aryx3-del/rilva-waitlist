export const MESSAGE_REACTIONS = ['♥', '😊', '😂', '✨', '👍'];
export const MAX_VOICE_BYTES = 192 * 1024;
export const MAX_VOICE_SECONDS = 30;
export const messagePreview = message => message?.kind === 'voice' ? 'Voice note' : message?.text || '';
export function publicMessage(id, value, iso) {
  return { id, text: value.text || '', senderUid: value.senderUid, sequence: value.sequence, createdAt: iso(value.createdAt),
    ...(value.kind === 'voice' ? { kind: 'voice', voice: { duration: value.voice.duration, bytes: value.voice.bytes } } : {}),
    ...(value.reply ? { reply: { id: value.reply.id, senderUid: value.reply.senderUid, text: value.reply.text } } : {}),
    reactions: value.reactions || {} };
}
