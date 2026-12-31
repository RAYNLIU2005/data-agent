import { executionWindowMs } from '../../packages/authorization/turn-grants.js';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { isSchedule, openStore, scopeKey } from '../../packages/scheduling/store.js';
import { executionContext } from '../../packages/scheduling/context.js';
import { enclosingChat } from '../feishu/topics.js';
import { hostCapabilities,nativeSchedule } from './native-schedule.js';
import { publishScheduled } from '../feishu/scheduled-publisher.js';

export function mountScheduling(ctx, opts, mark, admit, life) {
  let store, busy, analysis, closed=false;
  const file=join(opts.state,'scheduling','tasks.sqlite');
  const db=()=>store ??= openStore(opts.state);
  const supported=()=>typeof ctx.im?.send==='function' && typeof ctx.im?.chat==='function';
  const permitted=(chat,sender)=> (!opts.user || opts.user===sender) && (!opts.chat || opts.chat===chat);
  const native=opts.nativeEnabled===true;
  const analysisEnabled=()=>native && !!opts.analyze && !!opts.schedulePreset && hostCapabilities(ctx).native &&
    typeof opts.appSecret==='function' && typeof ctx.im?.bot==='function' && hostCapabilities(ctx).sessionController;
  const stop=new AbortController();
  const lifetime=AbortSignal.any([life.signal,stop.signal]);
  function allowed(task) {
    try {
      const c=executionContext(task,task.next);
      return !closed && !lifetime.aborted && c.tenant===opts.tenant && c.bot===opts.bot &&
        permitted(c.chat,c.creator) && (!opts.user || c.principal.kind==='user');
    } catch {return false;}
  }
  async function publish(key,body,operationId,{task,slot,signal,valid}) {
    const context=executionContext(task,slot);
    const limit=AbortSignal.timeout(task.spec.analyze?executionWindowMs:30000);
    const combined=AbortSignal.any([lifetime,signal,limit]);
    if (!valid()) return {status:'cancelled'};
    let done;
    const timeout=new Promise(resolve=>{
      done=()=>resolve({status:'uncertain'});
      combined.addEventListener('abort',done,{once:true});
    });
    try {
      const work=task.spec.analyze ?
        opts.analyze({task,context,operationId,signal:combined,valid}) :
        publishScheduled(ctx,key,body,operationId,context,combined,opts.scheduleCards,valid);
      return await Promise.race([work,timeout]);
    } finally {combined.removeEventListener('abort',done);}
  }
  async function pump() {
    if (closed || busy || !supported() || !store && !existsSync(file)) return;
    const release=admit();
    if (!release) return;
    busy=(async()=>{
      const pending=db();
      const adapter=native && nativeSchedule(ctx,opts.schedulePreset,opts.scheduleCwd);
      if (adapter) await pending.syncNative(adapter,allowed,AbortSignal.any([lifetime,AbortSignal.timeout(20000)]));
      // An analysis can take minutes. Keep polling the clock and delivering reminders during it.
      if (!analysis && adapter && analysisEnabled()) {
        const finish=admit();
        if (finish) analysis=pending.tick(publish,t=>allowed(t) && t.provider==='native' &&
          t.spec.analyze && t.sync==='已同步',Date.now,1)
          .catch(()=>mark('schedule',{status:'analysis-failed'}))
          .finally(()=>{analysis=undefined;finish();});
      }
      await pending.tick(publish,t=>allowed(t) && !t.spec.analyze && (t.provider!=='native' || Boolean(adapter)));
    })().catch(()=>mark('schedule',{status:'poll-failed'})).finally(()=>{busy=undefined; release();});
    await busy;
  }
  mark('schedule',{status:supported()?'transport-detected':'transport-unavailable',capabilities:hostCapabilities(ctx),native,analysisEnabled:analysisEnabled()});
  const timer=setInterval(pump,30000);
  timer.unref?.();
  ctx.effect(()=>async()=>{
    closed=true;
    clearInterval(timer);
    stop.abort();
    await busy;
    await analysis;
    store?.close();
  });
  return (r,destination)=>{
    if (!isSchedule(r.text)) return;
    if (closed || !supported()) return {text:'当前宿主缺少定时投递能力，请核验 DSH 版本。'};
    if (!permitted(r.chat,r.sender) || opts.user && r.scope!=='dm' ||
        destination.bot!==opts.bot || enclosingChat(destination.ref)?.id!==r.chat ||
        destination.key!==opts.bot+'|'+destination.ref.id) return {text:'当前身份或会话无法管理定时任务。'};
    try {
      const scope=scopeKey(opts,r,destination);
      if (native && !nativeSchedule(ctx,opts.schedulePreset,opts.scheduleCwd) &&
          /^(?:确认(?!删除)|恢复|修改|[/]定时|以后|请|每)/u.test(r.text))
        return {text:'原生调度服务或隔离时钟预设不可用，未启用本地替代调度。'};
      const result=db().handle({scope,destination:destination.key,message:r.id,text:r.text,provider:native?'native':'local',analysisEnabled:analysisEnabled()});
      if (native && /^(确认|恢复|暂停)/u.test(r.text)) queueMicrotask(pump);
      return result;
    } catch (error) {
      if (error.message==='UNVERIFIED_TASK_TOPIC') return {text:'请回到原群话题并 @ 机器人。'};
      mark('schedule',{status:'store-unavailable'});
      return {text:'任务存储不可用，请稍后查看任务状态。'};
    }
  };
}
