// Admission for the production bot after the native Lark long connection decodes an event.
export const prodApp='cli_aa04243f37f81bc4';
// Admit addressed messages only for this bot; verify tenant and sender before dispatch.
export const addressedSource=Object.freeze({id:'warehouse-production-addressed',bot:'lark:'+prodApp,store:'addressed',writable:true});
export function selectProductionEvent(session, tenant, now=Date.now(), resolveTopic=(_scope,mid,root,thread)=>root??thread??mid) {
  const m=session?.message, wire=m?.raw?.message, sender=m?.raw?.sender;
  if (!tenant || session?.bot?.id!=='lark:'+prodApp || session.type!=='message' ||
      !wire || !sender || sender.tenant_key!==tenant || sender.sender_type!=='user' ||
      !/^ou_[A-Za-z0-9_-]+$/.test(sender.sender_id?.open_id??'') || sender.sender_id.open_id!==m.sender?.id ||
      !/^oc_[A-Za-z0-9_-]+$/.test(wire.chat_id??'') || wire.chat_id!==m.chat?.id ||
      !/^om_[A-Za-z0-9_-]+$/.test(wire.message_id??'') || wire.message_id!==m.id ||
      !Number.isSafeInteger(Number(wire.create_time)) || Math.abs(Number(wire.create_time)-now)>120000) return null;
  if (wire.chat_type==='p2p' ? m.chat.type!=='direct' : wire.chat_type!=='group'||m.chat.type!=='group'||m.mentions?.self!==true) return null;
  const referrer=m.referrer, eventId=referrer?.event_id;
  if (referrer && (referrer.messageId!==m.id || referrer.chatId!==m.chat.id || referrer.chatType!==m.chat.type)) return null;
  if (eventId!==undefined && (typeof eventId!=='string' || !/^[A-Za-z0-9_-]{1,160}$/.test(eventId))) return null;
  const group=wire.chat_type==='group';
  let topic;
  if(group){try{topic=resolveTopic([prodApp,tenant,wire.chat_id],m.id,wire.root_id??m.thread?.root,wire.thread_id??m.thread?.id)}catch{return null}}
  return {topic,...(eventId?{eventId}:{}),feishu_context:{app_id:prodApp,chat_type:wire.chat_type,chat_id:wire.chat_id,sender_open_id:m.sender.id,message_id:m.id},
    subject:{type:group?'group':'person',id:group?wire.chat_id:m.sender.id},
    sessionKey:JSON.stringify(group?[prodApp,tenant,'group-topic-v1',wire.chat_id,topic]:[prodApp,tenant,wire.chat_type,wire.chat_id,m.sender.id,m.thread?.id??''])};
}
