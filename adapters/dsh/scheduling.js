import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { isSchedule, openStore, scopeKey } from '../../packages/scheduling/store.js';
import { enclosingChat } from '../feishu/topics.js';

// Only this adapter knows about the DSH IM service. Never synthesize a relay.
export function mountScheduling(ctx, opts, mark, admit, life) {
  let store, busy, closed=false;
  const file=join(opts.state,'scheduling','tasks.sqlite');
  const db=()=>store ??= openStore(opts.state);
  const supported=()=>typeof ctx.im?.send==='function' && typeof ctx.im?.chat==='function';
  const permitted=(chat,sender)=> (!opts.user || opts.user===sender) && (!opts.chat || opts.chat===chat);
  function allowed(task) {
    const [tenant,bot,kind,chat,sender]=JSON.parse(task.scope);
    return !closed && !life.signal.aborted && tenant===opts.tenant && bot===opts.bot &&
      permitted(chat,sender) && (!opts.user || kind==='dm');
  }
  async function pump() {
    if (closed || busy || !supported() || !store && !existsSync(file)) return;
    const release=admit();
    if (!release) return;
    busy=(async()=>{
      const pending=db();
      await pending.tick(async (key,body,operationId)=>{
        const destination=ctx.im.chat(key);
        if (!destination || destination.bot!==opts.bot || key!==destination.key ||
            key!==opts.bot+'|'+destination.ref?.id || closed || life.signal.aborted) return {status:'failed'};
        let timeout;
        try {
          return await Promise.race([
            ctx.im.send(key,body,{operationId}),
            new Promise(resolve=>{timeout=setTimeout(()=>resolve({status:'uncertain'}),30000);})
          ]);
        } finally {clearTimeout(timeout);}
      }, t=>{
        if (!allowed(t)) return false;
        const [,bot,kind,chat]=JSON.parse(t.scope);
        return t.destination===bot+'|'+chat && kind==='dm' ||
          kind==='group' && t.destination.startsWith(bot+'|'+chat+'#om_');
      });
    })().catch(()=>mark('schedule',{status:'poll-failed'})).finally(()=>{busy=undefined; release();});
    await busy;
  }
  mark('schedule',{status:supported()?'transport-detected':'transport-unavailable'});
  const timer=setInterval(pump,30000);
  timer.unref?.();
  ctx.effect(()=>async()=>{
    closed=true;
    clearInterval(timer);
    await busy;
    store?.close();
  });
  return (r,destination)=>{
    if (!isSchedule(r.text)) return;
    if (closed || !supported()) return {text:'当前宿主缺少定时投递能力，请核验 DSH 版本。'};
    if (!permitted(r.chat,r.sender) || opts.user && r.scope!=='dm' ||
        destination.bot!==opts.bot || enclosingChat(destination.ref)?.id!==r.chat ||
        destination.key!==opts.bot+'|'+destination.ref.id) return {text:'当前身份或会话无法管理定时任务。'};
    try {
      return db().handle({scope:scopeKey(opts,r),destination:destination.key,message:r.id,text:r.text});
    } catch {
      mark('schedule',{status:'store-unavailable'});
      return {text:'任务存储不可用，请稍后查看任务状态。'};
    }
  };
}
