// A group grants data scope; only the original topic and creator may manage a task.
export function taskScope(opts, request, destination) {
  const parts=[opts.tenant,opts.bot,request.scope,request.chat,request.sender];
  if (request.scope==='group') {
    const ref=destination?.ref;
    if (ref?.type!=='thread' || ref.parent?.id!==request.chat ||
        !['group','topic'].includes(ref.parent.type) ||
        !/^om_[a-zA-Z0-9_-]{1,160}$/.test(ref.rootMessageId ?? '') ||
        ref.id!==request.chat+'#'+ref.rootMessageId) throw Error('UNVERIFIED_TASK_TOPIC');
    parts.push(ref.rootMessageId);
  }
  return JSON.stringify(parts);
}

export function executionContext(task, slot, type='scheduled') {
  const [tenant,bot,kind,chat,sender,root]=JSON.parse(task.scope);
  if (!['scheduled','manual_run','interactive'].includes(type) ||
      ![tenant,bot,chat,sender].every(x=>typeof x==='string' && x) ||
      !['dm','group'].includes(kind) ||
      (kind==='group' ? !/^om_[\w-]{1,160}$/.test(root ?? '') : root!==undefined) ||
      task.destination!==bot+'|'+chat+(root?'#'+root:'')) throw Error('UNVERIFIED_TASK_TARGET');
  return Object.freeze({type,tenant,bot,creator:sender,chat,root,
    principal:Object.freeze({kind:kind==='dm'?'user':'group',id:kind==='dm'?sender:chat}),
    destination:task.destination,task:task.id,revision:task.version,slot,
    sqlEligibility:type==='scheduled'?(task.spec?.analyze && task.provider==='native' && task.confirmation ?
      'REQUIRE_VERIFIED_CONFIRMATION':'BLOCKED_NO_DELEGATION'):'REQUIRE_LIVE_RELAY'});
}
