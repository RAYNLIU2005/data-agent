import {scopedView} from './scoped-view.js';
import {randomUUID} from 'node:crypto';
export const route=Object.freeze({provider:'glinet',model:'gpt-6.2-sol',reasoningEffort:'max'});
const prefix='manufacturing-analyst-method-peer-';
const peer=a=>a?.session?.id?.startsWith(prefix);
// Children have their own preset and see neither the parent history nor its tools.
export function fencePeers(ctx){
  ctx.on('agent/created',({agent})=>{if(peer(agent)){agent.ctx.tools.restrict({allow:[]});agent.ctx.tools.setHosts(scopedView(agent,[]))}},{global:true,prepend:true});
  ctx.tools.guard(exec=>peer(exec.agent)?'Method reviewer has no tools.':undefined);
  ctx.on('agent/pre-step',({agent},next)=>peer(agent)&&agent.ctx.tools.getAll(agent).length?{kind:'reject'}:next(),{global:true,prepend:true});
}
export function selectMax(agent){const s=agent.model.current();if(Object.keys(route).some(k=>s?.[k]!==route[k]))agent.model.select({...route})}
export async function advice(ctx,parent,text,life,mark,level){
  const manager=ctx.get('subagents'), provider=manager?.getProvider('spawn');
  if(!provider?.capabilities?.agentPreset||provider.inheritsParentContext!==false){mark('team',{status:'unavailable'});return ''}
  const signal=AbortSignal.any([life,AbortSignal.timeout(25000)]);let act,dispose;
  const stop=()=>dispose??=act?.dispose().catch(()=>{});
  try{
    act=await manager.startActivation({provider:'spawn',parent,signal,childId:prefix+randomUUID(),agentPreset:'manufacturing-analyst-method-only',agentOptions:{...route,reasoningEffort:level},delivery:'caller',maxDepth:1,label:'数仓分析口径复核',prompt:[{type:'text',text}]});
    signal.addEventListener('abort',stop,{once:true});if(signal.aborted)stop();
    const r=await act.result;signal.throwIfAborted();const note=r.stopReason==='completed'?r.output.filter(x=>x.type==='text').map(x=>x.text).join('').trim().slice(0,1200):'';
    mark('team',{status:note?'completed':'unavailable',effort:level});return note;
  }catch{mark('team',{status:signal.aborted?'cancelled-or-timeout':'unavailable'});return ''}
  finally{signal.removeEventListener('abort',stop);await stop()}
}
