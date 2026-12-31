import { admissionWindowMs } from '../../packages/authorization/turn-grants.js';
import { enclosingChat, isGroupChat, matchesThread } from '../feishu/topics.js';
import analyst from '#analyst';
export const appId = analyst.appId;
export const addressedSource = Object.freeze({
  id: analyst.addressed,
  bot: 'lark:' + appId,
  store: 'addressed',
  writable: true
});
export function selectEvent(session, tenant, now = Date.now(), resolveTopic = (_scope, mid, root, thread) => root ?? thread ?? mid) {
  const m = session?.message,
    wire = m?.raw?.message,
    sender = m?.raw?.sender;
  const parent = enclosingChat(m?.chat);
  if (!tenant || session?.bot?.id !== 'lark:' + appId || session.type !== 'message' || !wire || !sender || sender.tenant_key !== tenant || sender.sender_type !== 'user' || !/^ou_[A-Za-z0-9_-]+$/.test(sender.sender_id?.open_id ?? '') || sender.sender_id.open_id !== m.sender?.id || !/^oc_[A-Za-z0-9_-]+$/.test(wire.chat_id ?? '') || wire.chat_id !== parent?.id || !/^om_[A-Za-z0-9_-]+$/.test(wire.message_id ?? '') || wire.message_id !== m.id || !Number.isSafeInteger(Number(wire.create_time)) || Math.abs(Number(wire.create_time) - now) > admissionWindowMs) return null;
  const group = wire.chat_type === 'group' || wire.chat_type === 'topic';
  if (group ? !isGroupChat(m.chat) || m.mentions?.self !== true : wire.chat_type !== 'p2p' || m.chat.type !== 'direct') return null;
  if (wire.chat_type === 'topic' && parent.type !== 'topic') return null;
  const referrer = m.referrer,
    eventId = referrer?.event_id;
  if (referrer && (referrer.messageId !== m.id || referrer.chatId !== parent.id || referrer.chatType !== parent.type)) return null;
  if (eventId !== undefined && (typeof eventId !== 'string' || !/^[A-Za-z0-9_-]{1,160}$/.test(eventId))) return null;
  let root, topic;
  if (group) {
    if (m.chat.type === 'thread') {
      root = wire.root_id || m.id;
      if (!referrer || !wire.thread_id || root === m.id && parent.type !== 'topic' || !matchesThread(m.chat, parent, root)) return null;
    } else if (wire.thread_id) return null;
    try {
      // Lark also includes root_id on timeline quotes. Only a real thread can reuse that root.
      topic = resolveTopic([appId, tenant, wire.chat_id], m.id, root, wire.thread_id);
    } catch {
      return null;
    }
  }
  return {
    topic,
    root,
    chatType: parent.type,
    ...(eventId ? {
      eventId
    } : {}),
    feishu_context: {
      app_id: appId,
      chat_type: group ? 'group' : wire.chat_type,
      chat_id: wire.chat_id,
      sender_open_id: m.sender.id,
      message_id: m.id
    },
    subject: {
      type: group ? 'group' : 'person',
      id: group ? wire.chat_id : m.sender.id
    },
    sessionKey: JSON.stringify(group ? [appId, tenant, 'group-topic-v1', wire.chat_id, topic] : [appId, tenant, wire.chat_type, wire.chat_id, m.sender.id, m.thread?.id ?? ''])
  };
}
