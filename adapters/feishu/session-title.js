import { enclosingChat } from './topics.js';

const titleLimit = 80;
const divider = ' · ';
const segmenter = new Intl.Segmenter('zh', {granularity: 'grapheme'});

function compact(value) {
  return typeof value === 'string' ? value.replace(/[\p{Cc}\p{Cf}\s]+/gu, ' ').trim() : '';
}

function truncate(text, limit) {
  if (Buffer.byteLength(text) <= limit) return text;
  const ellipsis = '…';
  let output = '', size = Buffer.byteLength(ellipsis);
  for (const {segment} of segmenter.segment(text)) {
    size += Buffer.byteLength(segment);
    if (size > limit) break;
    output += segment;
  }
  return output.trimEnd() + ellipsis;
}

function titleSummary(text) {
  if (typeof text !== 'string') return '';
  const first = text
    .replace(/```[\s\S]*?(?:```|$)/gu, ' ')
    .replace(/\b(?:qgw|sk)[_-][\w-]+\b/gu, ' ')
    .replace(/(?:bearer\s+|(?:令牌|密钥|密码|token|secret|password)\s*[:：=]\s*)\S+/giu, ' ')
    .replace(/https?:\/\/\S+/giu, ' ')
    .split(/[。！？!?\r\n]/u).map(compact).find(Boolean);
  if (/^(?:SELECT|WITH|INSERT|UPDATE|DELETE)\s/iu.test(first ?? '')) return '数据查询';
  return first ?? '';
}

export async function feishuSessionTitle(event, request, summary, signal, scheduled=false) {
  const {bot, message} = event;
  const group = request.scope === 'group';
  let name = compact(group ? enclosingChat(message.chat.ref)?.name : message.sender.name);
  if (!name && bot.adapterName === 'lark') {
    try {
      const timeout = AbortSignal.any([signal, AbortSignal.timeout(1800)]);
      if (group) {
        name = compact((await bot.api?.getChat?.(request.chat, {}, timeout))?.name);
      } else {
        const {user} = await bot.api?.answer?.('GET', `/contact/v3/users/${encodeURIComponent(request.sender)}`, {
          params: {user_id_type: 'open_id'}, signal: timeout
        }) ?? {};
        if (!user?.open_id || user.open_id === request.sender) name = compact(user?.name);
      }
    } catch {
      // Name metadata can be unavailable with the bot's existing scopes.
    }
  }
  signal.throwIfAborted();
  const subject = truncate((scheduled ? '⏰ ' : '') + (name || (group ? '飞书群聊' : '飞书私聊')), 38);
  const topic = titleSummary(summary) || titleSummary(request.text) || '新会话';
  return {
    title: subject + divider + truncate(topic, titleLimit - Buffer.byteLength(subject + divider)),
    resolved: Boolean(name)
  };
}
