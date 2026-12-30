import {definitions} from './agent-tool.js';
import {scopedView} from './scoped-view.js';
import {adsDef} from './ads-summary.js';

function channelProjection(tool){
  const {start_date,end_date}=tool.parameters.properties;
  return {...tool,description:'按已核定的时间范围和渠道汇总曝光及点击。渠道由工具分组，传入含首尾的起止日期。',
    parameters:{type:'object',additionalProperties:false,required:['start_date','end_date'],
      properties:{start_date,end_date,grain:{type:'string',enum:['period']}}}};
}

export function installFence(ctx,owned,mark,extra=[],fixedChannelScope=()=>false){
  const installed=new WeakMap();
  const install=agent=>{
    if(!owned(agent.session.id)||installed.has(agent))return;
    const reg=agent.ctx.tools, defs=[...definitions(),...extra];
    // Names only, never skill contents, arguments, or tool results.
    const before=reg.getAll(agent).map(d=>d.name).filter(n=>!defs.some(d=>d.name===n));
    const summarize=defs.find(def=>def.name===adsDef?.name);
    const projected=summarize===undefined ? undefined : channelProjection(summarize);
    const project=def=>def===summarize&&projected!==undefined&&fixedChannelScope(agent) ? projected : def;
    try {
      const dispose=ctx.effect(function* () {
        yield reg.restrict({allow:[]});
        for(const def of defs)yield reg.register(def);
        yield reg.setHosts(scopedView(agent,defs,project));
        yield ()=>installed.delete(agent);
      });
      installed.set(agent,{view:()=>defs.map(project),dispose});
    } catch (error) {
      if (defs.some(def=>error?.message===`tool "${def.name}" is already registered in this scope`)) {
        throw Object.assign(new Error('Warehouse session has tool registrations from before the reload',{cause:error}),{code:'WAREHOUSE_TOOL_SCOPE_STALE'});
      }
      throw error;
    }
    mark('tool-view',{status:'installed',allowed:defs.map(d=>d.name),excluded:before});
  };
  ctx.tools.guard(exec=>{
    if(exec.agent&&owned(exec.agent.session.id)&&!installed.get(exec.agent)?.view().some(d=>d.name===exec.name&&d===exec.definition))return 'Only pinned Feishu tools may run.';
  });
  ctx.on('agent/disposed',({agent})=>installed.get(agent)?.dispose(),{global:true});
  ctx.on('agent/created',({agent})=>install(agent),{global:true});
  ctx.on('agent/pre-step',async({agent},next)=>{
    if(!owned(agent.session.id))return next();
    if(!installed.has(agent)){install(agent);mark('mcp-fence',{status:'late-mount-rejected'});return {kind:'reject'}}
    const defs=installed.get(agent).view(),visible=ctx.tools.getAll(agent);
    if(visible.length!==defs.length||!defs.every(d=>visible.includes(d))){mark('mcp-fence',{status:'tool-view-mismatch',visible:visible.map(d=>d.name)});return {kind:'reject'}}
    mark('mcp-fence',{status:'warehouse-pinned-tools',count:visible.length});return next();
  },{prepend:true,global:true});return install;
}
