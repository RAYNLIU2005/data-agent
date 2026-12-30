// The Lark adapter removes only this application's own reaction. The text receipt uses DSH's durable operation key.
export function feedback(mark){const active=new Map();
 function end(key){const s=active.get(key);if(!s)return;active.delete(key);clearTimeout(s.timer);void s.added.then(ok=>{if(ok)return s.bot.deleteReaction({id:s.mid},'Typing')}).catch(()=>mark('feedback',{status:'reaction-cleanup-failed'}))}
 function begin(e,mid,group){const key=e.message.key;if(active.has(key))return active.get(key).ack;const s={bot:e.bot,mid};active.set(key,s);
  s.added=Promise.resolve().then(()=>e.bot.createReaction({id:mid},'Typing')).then(()=>true,()=>{mark('feedback',{status:'reaction-unavailable'});return false});
  s.timer=setTimeout(()=>end(key),180000);s.timer.unref?.();
  return s.ack=Promise.resolve().then(()=>e.reply('收到，正在处理你的问题。',{operationId:'manufacturing-analyst:received:'+mid,...group?{thread:true}:{}})).then(r=>mark('ack',{status:r?.status??'unknown'}),()=>mark('ack',{status:'failed'}));
 }
 return {begin,end,close(){for(const key of active.keys())end(key)}}
}
