import { deliveryExpired, transportSignal } from '../authorization/delivery-window.js';
import { createHash } from 'node:crypto';
import { renderCards } from './render.mjs';
import { httpStatus } from './presentation-status.mjs';
const denied = () => ({
  status: 'unbound',
  confirmed: 0,
  pages: 0
});
const refPattern = /^om_[\w-]{1,128}$/u;
const diagnosticCode = (...values) => values.find(value => typeof value === 'string' && /^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+$/.test(value) && value.length <= 64);
const deliveryError = (stage, error) => ({
  stage,
  code: diagnosticCode(error?.code, error?.message) ?? (stage === 'render' ? 'CARD_RENDER_FAILED' : 'CARD_SEND_FAILED'),
  http_status: httpStatus(error?.statusCode ?? error?.status)
});

// Admitted incoming message and IO are owned by the same bot and chat.
function binding(activity, io, bot, expectedBot) {
  const chat = activity.trigger?.chat;
  const ref = activity.trigger?.referrer;
  const threaded = chat?.ref?.type === 'thread';
  const enclosing = threaded ? chat.ref.parent : chat?.ref;
  if (!enclosing || !ref || !refPattern.test(ref.messageId) || ref.chatId !== enclosing.id || chat.key !== io.chat || chat.bot !== expectedBot || bot?.id !== expectedBot || !expectedBot.startsWith('lark:')) return;
  if (threaded ? !['group', 'topic'].includes(enclosing.type) : !['direct', 'group', 'topic'].includes(enclosing.type)) return;
  const thread = threaded ? '' : activity.trigger.thread?.id ?? ref.threadId ?? '';
  if (thread && thread !== ref.threadId && thread !== ref.rootId) return;
  return {
    key: JSON.stringify([chat.bot, chat.key, thread, activity.session?.sessionId]),
    from: ref.messageId,
    target: {
      chat: chat.ref,
      referrer: ref,
      ...(thread ? {
        thread
      } : {})
    }
  };
}
export function createCardDelivery({
  clock = Date.now,
  retain = 128,
  ttl = 15 * 60_000
} = {}) {
  const sent = new Map();
  const issue = (status, pages, confirmed, diagnostics = []) => ({
    status,
    pages,
    confirmed,
    diagnostics
  });
  function prune() {
    for (const [id, receipt] of sent) if (!receipt.pending && clock() - receipt.at > ttl) sent.delete(id);
    if (sent.size < retain) return true;
    const removable = [...sent].find(([, value]) => !value.pending);
    if (!removable) return false;
    sent.delete(removable[0]);
    return true;
  }
  async function publish(bundle, activity, io, bot, expectedBot, resources = {}) {
    const bound = binding(activity, io, bot, expectedBot);
    if (!bound) return denied();
    const operation = createHash('sha256').update(JSON.stringify([bound.key, bound.from, bundle.report.report_id])).digest('hex');
    const existing = sent.get(operation);
    if (existing) return existing.pending ?? existing.result;
    if (!prune()) return issue('busy', 0, 0);
    const token = {
      at: clock(),
      key: bound.key,
      reportId: bundle.report.report_id,
      revision: bundle.plan.revision,
      parts: []
    };
    sent.set(operation, token);
    const receipt = (status, pages, diagnostics) => ({
      ...issue(status, pages, token.parts.length, diagnostics),
      operation_id: operation,
      message_ids: token.parts.map(part => part.id)
    });
    const run = async () => {
      let ready;
      try {
        ready = await renderCards(bundle, {
          ...resources,
          uploadImage: bot.api?.uploadImage?.bind(bot.api)
        });
      } catch (error) {
        return receipt('render_failed', 0, [deliveryError('render', error)]);
      }
      for (const [index, card] of ready.cards.entries()) {
        try {
          if (deliveryExpired(activity)) return receipt(token.parts.length ? 'partial' : 'expired',ready.cards.length,ready.diagnostics);
          const part = await bot.sendPayload({
            msg_type: 'interactive',
            content: card
          }, bound.target, {
            index,
            previous: token.parts,
            quote: bound.from,
            options: {
              idempotencyKey: operation,
              signal: transportSignal(activity)
            }
          });
          if (!refPattern.test(part?.id)) return receipt(token.parts.length ? 'partial' : 'uncertain', ready.cards.length, [...ready.diagnostics, {
            stage: 'send',
            code: 'MESSAGE_RECEIPT_UNCONFIRMED'
          }]);
          token.parts.push(part);
        } catch (error) {
          const classified = bot.classify?.(error) ?? error;
          return receipt(token.parts.length ? 'partial' : classified?.published === 'no' ? 'rejected' : 'uncertain', ready.cards.length, [...ready.diagnostics, deliveryError('send', classified)]);
        }
      }
      return receipt('confirmed', ready.cards.length, ready.diagnostics);
    };
    token.pending = run().then(result => {
      token.result = result;
      token.pending = undefined;
      token.at = clock();
      return result;
    }).catch(error => {
      token.result = receipt('uncertain', 0, [deliveryError('send', error)]);
      token.pending = undefined;
      return token.result;
    });
    return token.pending;
  }
  async function update(operation, bundle, activity, io, bot, expectedBot, resources = {}) {
    const bound = binding(activity, io, bot, expectedBot);
    const token = sent.get(operation);
    if (!bound || !token || token.key !== bound.key || token.reportId !== bundle.report.report_id || clock() - token.at > ttl || token.result?.status !== 'confirmed' || token.pending || token.updating || bundle.plan.revision <= token.revision || token.parts.length !== 1 || typeof bot.editPayload !== 'function') return denied();
    token.updating = true;
    try {
      const ready = await renderCards(bundle, {
        ...resources,
        uploadImage: bot.api?.uploadImage?.bind(bot.api)
      });
      if (ready.cards.length !== 1) return issue('layout_changed', 0, 0);
      try {
        await bot.editPayload(token.parts[0], {
          msg_type: 'interactive',
          content: ready.cards[0]
        }, undefined, AbortSignal.timeout(12000));
      } catch (error) {
        if ((bot.classify?.(error) ?? error).published !== 'no') token.result = issue('uncertain', 1, 0);
        return issue('update_failed', 1, 0, [...ready.diagnostics, deliveryError('send', error)]);
      }
      token.revision = bundle.plan.revision;
      token.at = clock();
      return issue('confirmed', 1, 1, ready.diagnostics);
    } catch (error) {
      return issue('render_failed', 0, 0, [deliveryError('render', error)]);
    } finally {
      token.updating = false;
    }
  }
  return {
    publish,
    update
  };
}
