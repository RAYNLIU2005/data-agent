import analyst from '#analyst';
import { inboundText } from '../feishu/inbound-text.js';
import { createHash } from 'node:crypto';
import { selectEvent } from './profile.js';
const {
  owner
} = analyst;
export function admit(s, opts, resolve) {
  const e = selectEvent(s, opts.tenant, Date.now(), resolve);
  if (!e) return;
  const wire = s.message.raw.message;
  let text = inboundText(wire);
  if (typeof text !== 'string') return;
  for (const ref of wire.mentions ?? []) if (ref.id?.open_id === s.bot.selfId && typeof ref.key === 'string' && ref.key) text = text.replaceAll(ref.key, '');
  const c = e.feishu_context;
  return {
    createdAt: Number(wire.create_time),
    scope: c.chat_type === 'group' ? 'group' : 'dm',
    chat: c.chat_id,
    sender: c.sender_open_id,
    id: c.message_id,
    eventId: e.eventId,
    text: text.trim().slice(0, 12000),
    root: e.root,
    chatType: e.chatType,
    topic: e.topic,
    thread: c.chat_type === 'group' ? wire.thread_id ?? e.topic : s.message.thread?.id ?? '',
    sessionKey: e.sessionKey
  };
}
export function key(v) {
  return owner + ':' + createHash('sha256').update(v.scope === 'dm' ? JSON.stringify([v.scope, v.chat, v.thread]) : v.sessionKey).digest('hex');
}
export function ownsChatBinding(record, destination, request) {
  if (record.owner !== owner) return false;
  // DSH RC2 reloads persisted sessions with a default chat and no bindings array.
  // Its default must match the admitted destination, never just the parent group.
  if (record.bindings === undefined) return typeof destination.key === 'string' && record.chat === destination.key;
  return Array.isArray(record.bindings) && record.bindings.some(binding => binding?.home && (
    binding.chat === destination.key || request.scope === 'group' && binding.chat === destination.parent
      && (binding.thread === request.topic || binding.thread === request.thread)
  ));
}
export async function resetChatConversation(sessions, event, request, destination = event.message.chat) {
  const conversationKey = key(request);
  const record = sessions.get(conversationKey);
  if (!record) return '已开启新对话。';
  if (!ownsChatBinding(record, destination, request)) {
    throw Error('INVALID_RESET_SESSION');
  }
  const replaced = await sessions.reset(conversationKey, owner + ':/new', {
    operationId: owner + ':new:' + event.message.key,
    expectedGeneration: record.generation
  });
  return replaced ? '已开启新对话，下一条消息将使用新的上下文。' : '当前会话已经更新，可直接发送新问题。';
}
export function wantsKpiCards(text) {
  return /(?:指标\s*卡(?:片)?|\bKPI\s*(?:卡(?:片)?|cards?)|(?:数值|数字)\s*卡片)/iu.test(text) && !/(?:不(?:要|用|需(?:要)?)|无需|别|取消|省略|去掉|移除)\s*(?:生成|显示|展示|使用|放)?\s*(?:(?:数值|数字|核心)?指标|数值|数字|KPI)?\s*卡(?:片)?/iu.test(text) && !/(?:只(?:要|给我|用)|仅(?:要|输出|使用)?)\s*(?:纯?文字|正文|文本)/u.test(text);
}
