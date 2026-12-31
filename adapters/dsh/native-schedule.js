// DSH 0.4.0-rc.2 ScheduleService. Never expose the host-wide catalog to IM.
export function hostCapabilities(ctx) {
  const get=name=>{try{return ctx.get?.(name) ?? ctx[name];}catch{return undefined;}};
  const schedule=get('schedule');
  const has=(service,methods)=>methods.every(m=>typeof service?.[m]==='function');
  return {baseline:'0.4.0-rc.2',native:has(schedule,['create','view','edit','history']),
    workspace:has(get('workspaceRegistry'),['create','list']),
    titles:has(get('sessionTitle'),['get','rename']),
    transport:has(ctx.im,['chat','send']),sessionController:has(get('sessionController'),['create','resolveAgent'])};
}

function request(task, preset, cwd) {
  const s=task.spec;
  const expression=[s.minute%60,Math.floor(s.minute/60),s.monthday??'*','*',s.weekday??'*'].join(' ');
  return {title:'Data Agent · '+task.id,
    prompt:'定时信号 '+task.id+'。仅回复收到。不要调用工具、查询数据或发送消息。',
    timing:{kind:'cron',cron:{expression,time_zone:'Asia/Shanghai'}},
    target:{kind:'new_once',create:{agentPreset:preset,cwd}}};
}

export function nativeSchedule(ctx,preset,cwd) {
  if (!hostCapabilities(ctx).native || !preset || !cwd) return;
  const service=ctx.get?.('schedule') ?? ctx.schedule;
  return async (task, previous, signal)=>{
    const spec=request(task,preset,cwd);
    let entry;
    if (!previous) {
      if (task.removed || task.status!=='运行中') return {};
      entry=await service.create(spec,undefined,signal);
    } else {
      entry=await service.view({id:previous.id});
      signal.throwIfAborted();
      if (entry?.id!==previous.id || entry.code || entry.updatedAt!==previous.stamp ||
          entry.target?.sessionId!==previous.session || entry.title!==spec.title || entry.prompt!==spec.prompt)
        throw Error('NATIVE_DRIFT');
      const mutate=change=>service.edit({id:entry.id,expectedUpdatedAt:previous.stamp,...change},undefined,signal);
      if (task.removed) {
        const result=await mutate({action:'delete'});
        if (!result?.deleted) throw Error('NATIVE_DELETE_FAILED');
        return {};
      }
      const active=task.status==='运行中';
      if (task.version!==previous.revision || active!==(entry.status==='active')) {
        entry=await mutate({action:'update',patch:{active,timing:spec.timing}});
      }
    }
    if (!entry?.id || entry.title!==spec.title || entry.prompt!==spec.prompt ||
        (previous && (entry.id!==previous.id || entry.target?.sessionId!==previous.session)) ||
        entry.code || !entry.updatedAt || !entry.target?.sessionId ||
        // RC2 resolves new_once to session on the first delivery.
        !(entry.target.kind==='new_once' || previous && entry.target.kind==='session') || entry.kind!=='cron' ||
        entry.expression!==spec.timing.cron.expression || entry.timeZone!=='Asia/Shanghai' ||
        (entry.status==='active')!==(task.status==='运行中')) throw Error('NATIVE_CONTRACT');
    const link={id:entry.id,stamp:entry.updatedAt,session:entry.target.sessionId,revision:task.version};
    const receipt=entry.lastDelivery;
    if (entry.status!=='active' || !receipt || receipt.targetSessionId!==link.session ||
        !receipt.messageId || Date.parse(receipt.scheduledAt)<task.next) return {link};
    return {link,receipt};
  };
}
