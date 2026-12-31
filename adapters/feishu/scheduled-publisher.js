import { createHash } from 'node:crypto';
import {validateNative} from './native-card.js';
import {matchesThread} from './topics.js';

export function taskCard(text) {
  return validateNative({schema:'2.0',header:{title:{tag:'plain_text',content:'Data Agent · 定时任务'}},
    body:{elements:[{tag:'div',text:{tag:'plain_text',content:text}}]}});
}

export async function publishScheduled(ctx, destination, text, operationId, context, signal, useCard, valid) {
  const chat=ctx.im.chat(destination);
  if (!chat || chat.key!==context.destination || destination!==chat.key || chat.bot!==context.bot ||
      chat.key!==context.bot+'|'+chat.ref?.id) return {status:'failed'};
  if (context.root ? !matchesThread(chat.ref,{id:context.chat,type:chat.ref.parent?.type},context.root)
    || !['group','topic'].includes(chat.ref.parent?.type)
    : chat.ref.type!=='direct' || chat.ref.id!==context.chat) return {status:'failed'};
  signal.throwIfAborted();
  if (!useCard) return ctx.im.send(destination,text,{operationId,signal});
  // Require explicit live admission from the operator's publisher integration.
  const publisher=ctx.get?.('dataAgentScheduledPublisher');
  if (typeof publisher?.authorize!=='function') return {status:'failed'};
  const approved=await publisher.authorize(context,signal);
  if (approved!==true) return {status:'failed'};
  signal.throwIfAborted();
  if (!valid()) return {status:'cancelled'};
  const bot=ctx.im.bot?.(destination);
  if (!bot || bot.id!==context.bot || bot.adapterName!=='lark' || typeof bot.sendPayload!=='function') return {status:'failed'};
  return sendTaskCard(bot,chat,text,operationId,signal);
}

export async function sendTaskCard(bot, chat, text, operationId, signal) {
  if (!bot?.id || bot.id!==chat?.bot || chat.key!==bot.id+'|'+chat.ref?.id ||
      bot.adapterName!=='lark' || typeof bot.sendPayload!=='function') return {status:'failed'};
  const idempotencyKey=createHash('sha256').update(operationId).digest('hex').slice(0,48);
  const target={chat:chat.ref};
  if (chat.ref.type==='thread') {
    if (!matchesThread(chat.ref,chat.ref.parent,chat.ref.rootMessageId)) return {status:'failed'};
  } else if (chat.ref.type!=='direct') return {status:'failed'};
  signal.throwIfAborted();
  try {
    const part=await bot.sendPayload({msg_type:'interactive',content:typeof text==='string'?taskCard(text):validateNative(text)},target,{
      index:0,previous:[],options:{idempotencyKey,signal},
      ...(chat.ref.type==='thread'?{quote:chat.ref.rootMessageId}:{})
    });
    return /^om_[\w-]{1,128}$/.test(part?.id??'') ?
      {status:'confirmed',message_ids:[part.id]} : {status:'uncertain'};
  } catch (e) {return {status:e?.published==='no'?'failed':'uncertain'};}
}
