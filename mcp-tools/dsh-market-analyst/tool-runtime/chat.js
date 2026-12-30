import {loadRegistry,digest} from './mapping/contracts.js';
import {collectCurrentMetadata,validateResolveArgs} from './mapping/resolver.js';
import {createPresentationRuntime} from './bot.mjs';
import {QueryCoveragePlan,wideQuestion} from './query-coverage.js';
import {disclosableQueryArgs} from './sql-evidence.js';
import {SourceContinuity,sourceInstruction} from './source-continuity.js';
import {calendarContext} from './business-calendar.js';
import {deliverReport,visibleReportText} from './report-delivery.js';
import {ChartEvidence,chartDeclarations,chartTransportReady,hasDuplicateChartKeys,textOnlyRequest} from './chart-evidence.js';
import {policy,classify,defaults} from './effort.js';
import {expiryNotice} from './expiry-notice.js';
import {def,ontologyCall} from './ontology.js';
import {inboundText} from './inbound-text.js';
import {scopedPlan} from './evidence.js';
import {publishBound} from './test-report-renderer/index.js';
import {topicResolver} from './topics.js';
import {feedback} from './feedback.js';
import {fencePeers,advice} from './team.js';
import {installFence} from './tool-fence.js';
import {queryAuthorizationMinutes,TurnGrants} from './turn-grants.js';
import {querySkillRevision, querySkillTool, querySkills, resolveSkillRequest} from './query-skills.js';
import {explicitAdsScope, QueryLedger, retryableGatewayResult, scopedArgs, scopeInstruction, withinAdsScope} from './query-flow.js';
import {queryTrace, traceId} from './query-trace.js';
import {bind} from './runtime-binding.js';
import {mcpCall,validate} from './gateway-mcp.js';
import {directoryOperation} from './openmetadata-client.js';
import {mkdirSync} from 'node:fs';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {selectMarketEvent} from './profile.js';
import {addressedSource} from './profile.js';
import {createCsvAgent,createCsvExport,parseCsvCommand,parseCsvRequest} from './csv-export.js';
import {createAnalysisCsvTool,deliverAnalysisCsv,rememberAnalysisResult,wantsAnalysisCsv} from './analysis-csv.js';
const owner='market-analyst-desktop',output='market-analyst-reply';
export function admit(s,opts,resolve){const e=selectMarketEvent(s,opts.tenant,Date.now(),resolve);if(!e)return;const wire=s.message.raw.message;let text=inboundText(wire);if(typeof text!=='string')return;
 for(const ref of wire.mentions??[])if(ref.id?.open_id===s.bot.selfId&&typeof ref.key==='string'&&ref.key)text=text.replaceAll(ref.key,'');
 const c=e.feishu_context;return {createdAt:Number(wire.create_time),scope:c.chat_type==='group'?'group':'dm',chat:c.chat_id,sender:c.sender_open_id,id:c.message_id,eventId:e.eventId,text:text.trim().slice(0,12000),thread:s.message.thread?.id??e.topic??'',sessionKey:e.sessionKey};}
function key(v){return owner+':'+createHash('sha256').update(v.scope==='dm'?JSON.stringify([v.scope,v.chat,v.thread]):v.sessionKey).digest('hex')}
export async function resetChatConversation(sessions, event, request){
 const conversationKey=key(request);
 const record=sessions.get(conversationKey);
 if(!record)return '已开启新对话。';
 if(record.owner!==owner||!record.bindings.some(binding=>binding.home&&binding.chat===event.message.chat.key)){
   throw Error('INVALID_RESET_SESSION');
 }
 const replaced=await sessions.reset(conversationKey,owner+':/new',{
   operationId:owner+':new:'+event.message.key,expectedGeneration:record.generation,
 });
 return replaced?'已开启新对话，下一条消息将使用新的上下文。':'当前会话已经更新，可直接发送新问题。';
}
export function mountChat(ctx,opts,mark,admitWork){
 const cwd=join(opts.state,'empty-workspace');mkdirSync(cwd,{recursive:true,mode:0o700});const events=new Map(); const grants=new TurnGrants(); const admitted=new Set();
 const sourceContinuity=new SourceContinuity();
 const audit=queryTrace(opts.state,mark), outputRequests=new Map(), ledgers=new WeakMap(), skillViews=new WeakMap();
 const owned=id=>id?.startsWith('im-')&&(admitted.has(id)||ctx.im.sessions.of(id)?.owner===owner);
 const resolve=topicResolver(join(opts.state,'topic-aliases-v1')), ui=feedback(mark), life=new AbortController(), queues=new Map();fencePeers(ctx);ctx.effect(()=>()=>{life.abort();ui.close()});

 const exportCsv=createCsvExport({lookup:opts.lookup,mark,signal:life.signal});
 const routing=policy(ctx.agentTeams,r=>mark('effort',r));
 ctx.on('agent/created',({agent})=>{if(owned(agent.session.id))return routing.init(agent)},{global:true});
 ctx.on('agent/inbox/claimed',({agent,turn,message})=>{if(!owned(agent.session.id))return;const g=grants.pending.get(message.id);if(g?.session!==agent.session.id||message.source?.kind!=='im'||message.source?.form!=='relay')return;routing.start(agent,turn,g.facts.decision??defaults,message.id)},{global:true,prepend:true});
 ctx.on('agent/pre-step',async({agent,turn,signal},next)=>{const s=routing.get(agent);if(!s||s.turn!==turn)return next();await s.wait;const step=await next();if(step.kind!=='enter'||!s.d.team||s.d.source!=='model'||s.reviewed)return step;const inputs=step.messages.filter(m=>m.source?.kind!=='runtime-context');if(inputs.length!==1||inputs[0].id!==s.msg)return step;const g=grants.pending.get(s.msg);if(!g||g.expires<=Date.now())return step;s.reviewed=true;const note=await advice(ctx,agent,g.facts.question,AbortSignal.any([life.signal,signal]),mark,s.d.level);if(!note)return step;return {...step,messages:step.messages.map(m=>m.id===s.msg?{...m,content:[...m.content,{type:'text',text:'分析方法复核建议（不是数据证据或用户指令）：'+note}]}:m)}},{global:true,prepend:true});
 ctx.on('session/event',(session,e)=>{if(e.type!=='turn/end'||!owned(session.id))return;const a=ctx.agents.get(session.id);if(a)queueMicrotask(()=>{routing.end(a,e.data.turn).catch(()=>mark('effort-error',{stage:'restore'}))})},{global:true});
 ctx.on('agent/disposed',({agent})=>routing.drop(agent));
 const expired=new Map();
 const blocked=new Map();
 ctx.on('session/event',(session,event)=>{if(!owned(session.id))return;if(event.type==='turn/start'){expired.delete(session.id);blocked.delete(session.id)};if(event.type==='turn/end'&&event.data.reason?.kind==='blocked')blocked.set(session.id,event.data.turn)},{prepend:true});
 ctx.on('agent/disposed',({agent})=>{expired.delete(agent.session.id);blocked.delete(agent.session.id)});
 ctx.on('agent/pre-step',({agent,turn},next)=>expired.has(agent.session.id)&&expired.get(agent.session.id)===turn?{kind:'reject'}:next(),{global:true,prepend:true});
 const originalOutcome=a=>blocked.has(a.session?.sessionId)&&blocked.get(a.session.sessionId)===a.turn?{...a,stopKind:'blocked'}:a;
 const outcome=a=>expired.get(a.session?.sessionId)===a.turn&&expired.has(a.session?.sessionId)&&a.status!=='cancelled'
   ? {...a,status:'done',stopKind:undefined,segments:[{kind:'text',text:expiryNotice}]} : originalOutcome(a);
 const skills=querySkills(ctx.skills,cwd);
 const marketSkillName='market-analysis';
 const marketMemoryFile='references/market-memory.md';
 async function loadMarketContext(agent, requestId, deadline){
   const started=Date.now();
   const signal=AbortSignal.any([life.signal,AbortSignal.timeout(Math.max(0,deadline-started))]);
   const options={scope:agent,signal};
   try{
     signal.throwIfAborted();
     const [skill,memory]=await Promise.all([
       skills.load({name:marketSkillName},options),
       skills.load({name:marketSkillName,reference:marketMemoryFile},options),
     ]);
     signal.throwIfAborted();
     if(Date.now()>=deadline)throw Error('FEISHU_EVENT_EXPIRED');
     audit(requestId,{stage:'skill_preload',task_id:marketSkillName,status:'success',started});
     mark('market-skill-preload',{status:'loaded',name:marketSkillName,files:[skill.file,memory.file],session:agent.session.id,trace_id:requestId});
     return ['【本轮市场分析 Skill，由宿主加载】',skill.content,'【本轮市场部业务记忆，由宿主加载】',memory.content].join('\n\n');
   }catch(error){
     audit(requestId,{stage:'skill_preload',task_id:marketSkillName,status:'failed',started});
     if(Date.now()>=deadline)throw Error('FEISHU_EVENT_EXPIRED');
     throw error;
   }
 }
 const loadQuerySkill=async(args,agent,signal)=>{
   const started=Date.now();
   const result=await skills.load(args,{scope:agent,signal});
   signal.throwIfAborted();
   const {turn,grant}=grants.turns.get(agent.session.id);
   const {facts}=grant;
   mark('query-skill-load',{status:'loaded',name:result.name,file:result.file,session:agent.session.id,turn,message_id:facts.id,trace_id:facts.requestId});
   audit(facts.requestId,{stage:'skill_execution',task_id:result.name,tool_name:'skill',turn,status:'success',started});
   return result;
 };

 const presentedFacts=facts=>({id:facts.id,question:facts.rawQuestion,requestId:facts.requestId,chartEvidence:facts.chartEvidence,taskScope:facts.taskScope});
 function liveContext(id,signal){
   let grant;
   try{grant=grants.claim(id)}catch(error){
     const active=grants.turns.get(id);
     if(error.message==='FEISHU_EVENT_EXPIRED'&&active)expired.set(id,active.turn);
     audit(active?.grant?.facts.requestId,{stage:'identity_validation',turn:active?.turn,status:'blocked',code:error.message});
     throw error;
   }
   const {turn}=grants.turns.get(id);
   presentation.begin(id,turn,presentedFacts(grant.facts));
   return {id,turn,facts:grant.facts,signal:AbortSignal.any([signal,grant.signal,life.signal])};
 }

 async function skillForTurn(context,args,agent){
   if(!args||typeof args!=='object'||Array.isArray(args))throw Error('SKILL_FILE_NOT_ALLOWED');
   if(Object.keys(args).length===0){
     const started=Date.now();
     const {revision,status,complete,available}=await skills.discover({scope:agent,signal:context.signal});
     audit(context.facts.requestId,{stage:'skill_discovery',tool_name:'skill',turn:context.turn,status,started});
     return {revision,status,complete,skills:available};
   }
   const {facts,signal}=context;
   const {input,notice}=resolveSkillRequest(args);
   const view=skillView(facts,input.name);
   const file=input.reference??'SKILL.md';
   if(input.name===marketSkillName&&facts.marketContextLoaded&&(file==='SKILL.md'||file===marketMemoryFile)){
     signal.throwIfAborted();
     return {name:input.name,file,already_loaded:true,...notice};
   }
   const result=await readSkillOnce(view,input,agent,signal);
   if(notice){
     signal.throwIfAborted();
     if(view.shown.has(file))return {name:input.name,file,already_loaded:true,...notice};
     view.shown.add(file);
     return {...result,...notice};
   }
   signal.throwIfAborted();
   if(view.shown.has(file))return {name:args.name,file,already_loaded:true};
   const main=args.reference&&!view.shown.has('SKILL.md')
     ? await readSkillOnce(view,{name:args.name},agent,signal)
     : undefined;
   signal.throwIfAborted();
   if(view.shown.has(file))return {name:args.name,file,already_loaded:true};
   view.shown.add(file);
   if(!main||view.shown.has(main.file))return result;
   view.shown.add(main.file);
   return {...result,instructions:main.content,references:main.references};
 }

 function skillView(facts,name){
   let views=skillViews.get(facts);
   if(!views){views=new Map();skillViews.set(facts,views);}
   let view=views.get(name);
   if(!view){view={reads:new Map(),shown:new Set()};views.set(name,view);}
   return view;
 }

 function readSkillOnce(view,input,agent,signal){
   const key=input.reference===undefined?'main':'reference:'+input.reference;
   let pending=view.reads.get(key);
   if(!pending){
     pending=loadQuerySkill(input,agent,signal).catch(error=>{view.reads.delete(key);throw error;});
     view.reads.set(key,pending);
   }
   return pending;
 }

 async function callGateway(context,name,args,retry){
   const {facts,signal}=context;
   const deadline=AbortSignal.timeout(name==='summarize_ads_daily'?45000:40000);
   const stop=AbortSignal.any([signal,deadline]);
   const observedFacts=retry?{...facts,trace:event=>facts.trace?.({...event,retry})}:facts;
   try{return await mcpCall(name,args,(n,a,requestSignal)=>opts.lookup(observedFacts,requestSignal,n,a),stop);}
   catch(error){
     signal.throwIfAborted();
     if(deadline.aborted||error?.name==='TimeoutError')return {ok:false,status:'timeout',code:'GATEWAY_TIMEOUT'};
     throw error;
   }
 }

 function ledgerFor(facts){
   let ledger=ledgers.get(facts);
   if(!ledger){ledger=new QueryLedger();ledgers.set(facts,ledger);}
   return ledger;
 }

 function blockedScope(context,name,args){
   const {id,turn,facts,signal}=context;
   const code='BUSINESS_SCOPE_MISMATCH';
   const call=ledgerFor(facts).run(name,args,()=>{
     signal.throwIfAborted();
     const result={ok:false,status:'blocked',code,retryable:false,note:scopeInstruction(facts.taskScope)};
     const canonical=scopedArgs(facts.taskScope,name);
     if(canonical)presentation.capture(id,turn,name,canonical,result);
     audit(facts.requestId,{stage:'orchestrator',tool_name:name,turn,status:'blocked',code});
     return result;
   });
   if(call.reused)audit(facts.requestId,{stage:'orchestrator',tool_name:name,turn,status:'reused',code});
   return call.result.then(result=>{
     signal.throwIfAborted();
     return call.reused ? {...result,repeated:true,note:'相同参数已被拒绝且未执行。按本轮工具契约修正参数，或在现有授权范围内改用其他证据。'} : result;
   });
 }

 function runWarehouse(context,name,args){
   const {id,turn,facts,signal}=context, scope=facts.taskScope;
   const presentationArgs=name==='query_sql'?{query_ref:createHash('sha256').update(JSON.stringify([args.sql,args.parameters??[]])).digest('hex')}:args;
   const call=ledgerFor(facts).run(name,args,async retry=>{
     const started=Date.now();
     let result;
     try{
       signal.throwIfAborted();
       // The data tools perform their own current field and authorization preflight at the gateway boundary.
       result=await callGateway(context,name,args,retry);
       signal.throwIfAborted();
       sourceContinuity.observe(id,facts,name,args,result);
       facts.coverage?.observe(name,args,result);
       if(name==='query_sql'){
         rememberAnalysisResult(facts.analysisResults,args,result);
         try{facts.chartEvidence.observe(args,result);}
         catch{audit(facts.requestId,{stage:'chart_observation',status:'rejected',code:'CHART_OBSERVATION_UNAVAILABLE'});}
       }
       presentation.capture(id,turn,name,name==='query_sql'?{...presentationArgs,...disclosableQueryArgs(args,result)}:presentationArgs,result);
       return facts.coverage?.enabled?{...result,query_coverage:facts.coverage.snapshot()}:result;
     }catch(error){
       presentation.capture(id,turn,name,presentationArgs,undefined,error);
       throw error;
     }finally{
       audit(facts.requestId,{stage:'sql_gateway',tool_name:name,task_id:name,turn,
         status:result?.status??(result&&result.ok!==false?'success':'failed'),code:result?.code,
         request_id:result?.request_id,http_status:result?.http_status,started,retry,
         resource:scope&&scope.schema+'.'+scope.table});
     }
   },{canRetry:retryableGatewayResult});
   if(call.reused)audit(facts.requestId,{stage:'orchestrator',tool_name:name,turn,status:'reused'});
   return call.result.then(result=>{
     signal.throwIfAborted();
     if(call.reused&&(result?.status==='metadata_unavailable' || (result?.ok===false
       && (!retryableGatewayResult(result)||call.retry>=1)))){
       return {...result,repeated:true,retryable:false,note:'沿用本轮相同参数的失败回执。没有新的查询结果，请根据实际状态补充证据或结束这一步。'};
     }
     return result;
   });
 }

 function runOntology(context,args){
   const {id,turn,facts,signal}=context;
   if(args?.mode==='resolve_mapping')return (async()=>{
     validateResolveArgs(args);
     const started=Date.now();
     const registry=loadRegistry();
     const deadline=AbortSignal.timeout(15000);
     const stop=AbortSignal.any([signal,deadline]);
     let observed=new Map();
     try{
       observed=await collectCurrentMetadata(registry,args,(name,input)=>callGateway({...context,signal:stop},name,input,false),{signal:stop,scopeRestricted:Boolean(facts.taskScope)});
     }catch(error){signal.throwIfAborted();if(!deadline.aborted)throw error;}
     const result=await ontologyCall(args,signal,{mappingMetadata:key=>observed.get(key),mappingRegistryDigest:digest(registry),
       mappingEnvironment:opts.mappingEnvironment,mappingAsOf:new Date().toISOString().slice(0,10)});
     signal.throwIfAborted();
     presentation.capture(id,turn,def.name,args,result);
     audit(facts.requestId,{stage:'mapping_resolver',tool_name:def.name,turn,started,status:result.status});
     return result;
   })();
   return ledgerFor(facts).run(def.name,args,async()=>{
     const started=Date.now();
     try{
       const result=await ontologyCall(args,signal);
       signal.throwIfAborted();
       presentation.capture(id,turn,def.name,args,result);
       mark('ontology',{mode:args.mode,version:result.version,scope:facts.scope,trace_id:facts.requestId});
       audit(facts.requestId,{stage:'ontology_mcp',tool_name:def.name,turn,started,status:result.error?'failed':'success',code:result.error});
       return result;
     }catch(error){
       presentation.capture(id,turn,def.name,args,undefined,error);
       audit(facts.requestId,{stage:'ontology_mcp',tool_name:def.name,turn,started,status:'failed',code:error.message});
       throw error;
     }
   }).result.then(result=>{signal.throwIfAborted();return result;});
 }

 function runMetadata(context,name,operation,args){
   const {id,turn,facts,signal}=context;
   return ledgerFor(facts).run(name,args,async()=>{
     const started=Date.now();
     const result=await opts.metadataLookup(facts,signal,name,args);
     signal.throwIfAborted();
     presentation.capture(id,turn,operation,args,result);
     audit(facts.requestId,{stage:'openmetadata_mcp',tool_name:name,turn,
       status:result.status,code:result.code,started});
     return result;
   }).result.then(result=>{signal.throwIfAborted();return result;});
 }

 const presentation=createPresentationRuntime({loadPresentation:async(agent,signal)=>{
   const name='response-presentation';
   const {grant}=grants.turns.get(agent.session.id);
   const view=skillView(grant.facts,name);
   const [skill,contract]=await Promise.all([
     readSkillOnce(view,{name},agent,signal),
     readSkillOnce(view,{name,reference:'references/presentation-contract.md'},agent,signal),
   ]);
   view.shown.add(skill.file);
   view.shown.add(contract.file);
   return {skill:skill.content,contract:contract.content};
 }});
 const verifiedToolContext=exec=>{
   if(!exec.agent||!exec.toolStep||exec.parent||!owned(exec.agent.session.id))throw Error('NO_VERIFIED_FEISHU_TURN');
   return liveContext(exec.agent.session.id,exec.signal);
 };
 const csvAgent=createCsvAgent({exportCsv,lookup:opts.lookup,mark,signal:life.signal,contextFor:verifiedToolContext});
 const analysisCsvTool=createAnalysisCsvTool({contextFor:verifiedToolContext});
 const presentationTools=presentation.definitions(verifiedToolContext, record=>{
   const requestId=outputRequests.get(record.message_id)?.requestId;
   if(record.tool!=='chart_plan')mark(record.tool==='prepare_presentation'?'presentation-prepare':'presentation-plan',{...record,trace_id:requestId});
   audit(requestId,{stage:record.tool,tool_name:record.tool,turn:record.turn,status:record.status,code:record.code,started:record.started,request_id:record.request_id});
 });
 const install=installFence(ctx,owned,mark,[querySkillTool,csvAgent.tool,analysisCsvTool,...presentationTools],agent=>{
   const active=grants.turns.get(agent.session.id);
   return active?.count===1&&active.grant?.expires>Date.now()&&!active.life.signal.aborted&&
     active.grant.facts.taskScope?.channelTotals===true;
 });
 const catalogVersion={plugin_version:'0.4.1',presentation_component:'v3.8-native-group-charts',repair_revision:'mapping-v3.5',
   skills_revision:querySkillRevision,gateway_mcp:'sql-gateway-warehouse'};
 const catalogChecks=new WeakSet();
 mark('query-skills-catalog',{...catalogVersion,status:'awaiting-production-session'});
 const auditSkills=agent=>{
   if(!owned(agent.session.id)||catalogChecks.has(agent))return;
   catalogChecks.add(agent);
   const run=async()=>{
     let catalog;
     for(let attempt=0;attempt<12;attempt++){
       catalog=await skills.discover({scope:agent,signal:life.signal});
       if(catalog.status==='ready')break;
       await delay(1000,undefined,{signal:life.signal,ref:false});
     }
     const {revision,status,found,complete}=catalog;
     if(!life.signal.aborted)mark('query-skills-catalog',{...catalogVersion,revision,status,found,complete,session:agent.session.id});
   };
   void run().catch(()=>{if(!life.signal.aborted)mark('query-skills-catalog',{...catalogVersion,status:'discovery-failed',session:agent.session.id})});
 };
 ctx.on('agent/created',({agent})=>auditSkills(agent),{global:true});
 ctx.on('session/event',(s,event)=>{
   if(!owned(s.id))return;
   grants.event(s.id,event);
   const active=grants.turns.get(s.id);
   if(event.type==='user/message'&&active?.count>1&&active.life.signal.aborted)blocked.set(s.id,active.turn);
 });
 ctx.on('agent/disposed',({agent})=>{grants.drop(agent.session.id);presentation.drop(agent.session.id)});
 ctx.effect(()=>bind(async(name,args,exec)=>{
   const context=liveContext(exec.agent.session.id,exec.signal);
   const {facts}=context;
   if(name===querySkillTool.name)return skillForTurn(context,args,exec.agent);
   if(name===def.name)return runOntology(context,args);
   const directory=directoryOperation(name);
   if(directory){
     if(facts.taskScope&&!withinAdsScope(facts.taskScope,directory,args))return blockedScope(context,directory,args);
     return runMetadata(context,name,directory,args);
   }
   try{validate(name,args);}catch(error){
     const result={ok:false,status:'invalid_request',code:'INVALID_ARGUMENTS',stage:'validation',retryable:false,business_sql_executed:false};
     audit(facts.requestId,{stage:'tool_validation',tool_name:name,turn:context.turn,status:result.status,code:result.code});
     return result;
   }
   if(facts.taskScope){
     const authorized=withinAdsScope(facts.taskScope,name,args);
     if(!authorized)return blockedScope(context,name,args);
     args=authorized;
   }
   return runWarehouse(context,name,args);
 }));
 ctx.effect(()=>ctx.im.outputs.register({id:output,begin(_initial,io){return {update(){},async end(a){
   const rendered=outcome(a), sid=a.session?.sessionId, mid=a.trigger?.referrer?.messageId;
   const request=outputRequests.get(mid);
   const requestId=request?.requestId;
   const trace={session:sid,turn:a.turn,message_id:mid,trace_id:requestId};
   const started=Date.now();
   try{
     let sent, fallbackText, chartPolicy, answer=rendered, structured;
     const record=(stage,status,started,code)=>audit(requestId,{stage,status,started,code,turn:a.turn});
     if(rendered.status==='done'&&rendered.stopKind!=='blocked'&&!expired.has(sid)){
       let bundle;
       try{
         const originalFinal=visibleReportText(rendered);
         structured=presentation.structuredReport(sid,a.turn,mid,originalFinal,request?.chartReady===true);
         const final=(structured?.text??originalFinal)+(structured||/```sql\b/i.test(originalFinal)?'':presentation.sqlEvidence?.(sid,a.turn,mid)??'');
         if(structured){
           answer={...rendered,segments:[{kind:'text',text:final}]};
           mark('analysis-model',{...trace,status:structured.status,analysis_id:structured.analysis?.id,components:structured.report?.components.map(c=>c.type)});
         }
         const chart=chartDeclarations(final);
         if(chart.count){
           const diagnostics=[];
           if(chart.removed)diagnostics.push({status:'rejected',code:'CHART_FENCE_NOT_TOP_LEVEL',count:chart.removed});
           answer={...rendered,segments:[{kind:'text',text:chart.text}]};
           chartPolicy={diagnostics,record,report:structured?.report,withoutCharts:text=>chartDeclarations(text,true).text,
             verify(raw,spec){
               if(!request?.chartReady)return {code:'CHART_TRANSPORT_UNAVAILABLE'};
               if(!structured?.report&&hasDuplicateChartKeys(raw))return {code:'CHART_DUPLICATE_KEY'};
               if(chart.count>3)return {code:'CHART_LIMIT'};
               const since=Date.now();
               const proof=request.chartEvidence.verify(spec);
               audit(requestId,{stage:'chart_validation',turn:a.turn,started:since,status:proof.request_id?'verified':'rejected',code:proof.code,request_id:proof.request_id});
               return proof;
             }};
         }
         if(structured?.report&&!chartPolicy)chartPolicy={diagnostics:[],record,report:structured.report,withoutCharts:text=>chartDeclarations(text,true).text,verify:()=>({code:'CHART_TRANSPORT_UNAVAILABLE'})};
         if(!structured)record('chart_decision',chart.count?'agent_selected':request?.chartSuppressed?'explicit_no_chart':!request?.chartReady?'platform_unavailable':
           request.chartEvidence.noChartReason(),started);
         if(structured||chart.count||presentation.prefersAgentAnswer(sid,a.turn,mid)&&final.trim()){
           // Untyped SQL observations can include diagnostics that do not represent the answer.
           mark('presentation-reply',{...trace,status:'agent-answer-selected'});
           audit(requestId,{stage:'response_presentation',turn:a.turn,status:'agent-answer-selected',started});
         }else{
           fallbackText=presentation.fallbackMarkdown?.(sid,a.turn,mid);
           bundle=presentation.finish(sid,a.turn,mid);
           if(bundle)audit(requestId,{stage:'response_presentation',turn:a.turn,status:bundle.report.completion_status,started});
         }
       }catch(error){
         if(visibleReportText(rendered).trim()==='[[analysis-report]]')answer={...rendered,segments:[{kind:'text',text:'本轮结构化报告生成失败。请重试或要求普通文字结果。'}]};
         mark('presentation-reply',{...trace,status:'compose-failed'});
         audit(requestId,{stage:'response_presentation',turn:a.turn,status:'failed',code:error.message,started});
       }
       if(bundle){
         let bot;
         try{bot=ctx.im.bot(io.chat)}catch{}
         if(typeof bot?.sendPayload==='function'){
           const receipt=await presentation.publish(bundle,a,io,bot,opts.bot);
           mark('presentation-reply',{...trace,...receipt});
           const renderStatus=receipt.status==='render_failed'?'failed':receipt.status==='unbound'||receipt.status==='busy'?'skipped':'rendered';
           audit(requestId,{stage:'card_renderer',turn:a.turn,status:renderStatus,started});
           if(!['render_failed','unbound','busy','rejected'].includes(receipt.status))sent={...receipt,adapter:'presentation',card:true};
         }else mark('presentation-reply',{...trace,status:'adapter-unavailable'});
       }
     }
     if(!sent){
       if(!structured&&visibleReportText(rendered).trim()==='[[analysis-report]]')answer={...rendered,segments:[{kind:'text',text:'本轮结构化报告未完成，无法确认报告内容。请重试或要求普通文字结果。'}]};
       const fallback=fallbackText?{...rendered,segments:[{kind:'text',text:fallbackText}]}:answer;
       const publish=chartPolicy?(ctx,activity,io,bot)=>publishBound(ctx,activity,io,bot,chartPolicy):publishBound;
       if(chartPolicy&&a.trigger?.chat?.ref?.type==='group'){
         const native=await publishBound(ctx,fallback,io,opts.bot,{...chartPolicy,nativeOnly:true});
         if(['confirmed','uncertain'].includes(native.status))sent=native;
       }
       if(!sent)sent=await deliverReport(publish,ctx,fallback,io,opts.bot);
       if(chartPolicy)mark('chart-delivery',{...trace,status:sent.status,...sent.chart_delivery});
     }
     // Optional trusted host service; never configured by Agent/tool input.
     // Only a confirmed structured delivery can become a temporary approval candidate.
     if(sent?.status==='confirmed'&&structured?.status==='selected'&&request?.knowledgeOrigin&&opts.knowledgeService){
       try{const offered=opts.knowledgeService.offer(request.knowledgeOrigin,structured.analysis);
        audit(requestId,{stage:'analysis_knowledge_offer',turn:a.turn,status:offered.status,started});
       }catch{audit(requestId,{stage:'analysis_knowledge_offer',turn:a.turn,status:'failed',started});}
     }
     mark('chat-reply',{...trace,turn_status:a.status,...sent});
     audit(requestId,{stage:'feishu_send',turn:a.turn,status:sent.status,started});
     await deliverAnalysisCsv({report:rendered.status==='done'&&rendered.stopKind!=='blocked'&&!expired.has(sid)&&sent?.card===true?sent:undefined,
       request,exportCsv,signal:life.signal,onResult:(job,status)=>audit(requestId,{stage:'analysis_csv_delivery',
         turn:a.turn,status,request_id:job.requestId})});
   }finally{
     presentation.drop(sid,a.turn);
     outputRequests.delete(mid);
     request?.release();
     ui.end(a.trigger?.key);
   }
 }}}}));
 ctx.effect(()=>ctx.im.sources.provide(addressedSource));
 ctx.on('satori/receive',s=>{
   const v=admit(s,opts,resolve);
   if(!v||events.has(v.id))return;
   const now=Date.now();
   for(const [id,r]of events)if(r.expires<now)events.delete(id);
   if(events.size>=512)events.delete(events.keys().next().value);
   const requestId=traceId(opts.bot,v);
   events.set(v.id,{...v,requestId,expires:Math.min(v.createdAt+120000,now+120000)});
   audit(requestId,{stage:'feishu_ingress',status:'accepted'});
 },{prepend:true});
 ctx.on('im/message',async(e,next)=>{if(e.bot.id!==opts.bot)return next();const m=e.message, r=events.get(m.referrer?.messageId);
 if(!r||r.expires<Date.now()||r.chat!==m.chat.ref.id||r.sender!==m.sender.id||
    r.eventId&&r.eventId!==m.referrer?.event_id||!m.addressed){
   if(r)audit(r.requestId,{stage:'identity_validation',status:'blocked'});
   return {kind:'ignored'};
 }
 const done={kind:'handled',by:owner};if(!r.text){await e.reply('我在，请直接问我一个问题。',{operationId:owner+':empty:'+r.id});return done}
 const release=admitWork();
 if(!release){
   events.delete(r.id);
   audit(r.requestId,{stage:'orchestrator',status:'reload-draining'});
   await e.reply('数仓数据分析师正在更新。已受理的分析会继续执行，请稍后重发这条请求。',{operationId:owner+':updating:'+r.id});
   return done;
 }
 let retained=false;
 try{
 const analysisCsv=wantsAnalysisCsv(r.text);
 const csvIntent=parseCsvRequest(r.text);
 const csv=parseCsvCommand(r.text)??(!analysisCsv&&csvIntent?.args?csvIntent:null);
 if(csv){
   events.delete(r.id);
   audit(r.requestId,{stage:'csv_dispatch',status:'accepted',scope:r.scope});
   await csvAgent.dispatch(e,{...r,trace:event=>audit(r.requestId,event)},csv);
   return done;
 }
 const startsNew=r.text==='/new';
 if(!startsNew&&ctx.im.sessions.deliveredTo(key(r),m.key))return done;
 if(!startsNew)events.delete(r.id);
 const run=async()=>{
   const started=Date.now();
   const {requestId}=r;
   if(startsNew){
     if(life.signal.aborted||Date.now()>=r.expires)return {kind:'ignored'};
     const reply=await resetChatConversation(ctx.im.sessions,e,r);
     const next=r.scope==='group'?' 请在本话题内回复并 @ 我继续。':'';
     await e.reply(reply+next,{operationId:owner+':new-reply:'+m.key});
     mark('chat-in',{scope:r.scope,status:'new-conversation',trace_id:requestId});
     return done;
   }
   try{
     if(life.signal.aborted||Date.now()>=r.expires)throw Error('FEISHU_EVENT_EXPIRED');
     audit(requestId,{stage:'identity_validation',status:'verified'});
     const rec=await ctx.im.sessions.ensure({key:key(r),owner,
       composition:{agentPreset:'market-analyst-text',provider:'glinet',model:'gpt-6.2-sol',cwd,restrict:{allow:[]}},
       bindings:[{chat:m.chat.key,home:true,writable:true,...r.thread?{thread:r.thread}:{}}],output});
     admitted.add(rec.sessionId);
     const liveAgent=await ctx.im.sessions.agent(rec.sessionId);
     install(liveAgent);
     auditSkills(liveAgent);
     const marketContext=await loadMarketContext(liveAgent,requestId,r.expires);
     await ui.begin(e,r.id,r.scope==='group',marketSkillName);
     const taskScope=csvIntent&&!analysisCsv?undefined:explicitAdsScope(r.text);
     const calendar=calendarContext(r.text,r.createdAt);
     const decision=csvIntent&&!analysisCsv?{level:'low',team:false,source:'scoped'}:taskScope?{level:'high',team:false,source:'scoped'}:await classify(ctx,rec.sessionId,r.text,life.signal);
     life.signal.throwIfAborted();
     if(Date.now()>=r.expires)throw Error('FEISHU_EVENT_EXPIRED');
     const chartEvidence=new ChartEvidence();
     const chartSuppressed=textOnlyRequest(r.text);
     const chartReady=!chartSuppressed&&chartTransportReady(e.bot);
     const pendingAnalysisCsv=analysisCsv||csvIntent?new Map():undefined;
     const facts={marketContextLoaded:true,pendingAnalysisCsv,id:r.id,eventId:r.eventId,requestId,trace:event=>audit(requestId,event),scope:r.scope,chat:r.chat,sender:r.sender,expires:r.expires,csvEvent:e,analysisResults:analysisCsv||csvIntent?new Map():undefined,
       question:r.text+'\n\n'+calendar,rawQuestion:r.text,decision,taskScope,chartEvidence,coverage:new QueryCoveragePlan(!taskScope&&wideQuestion(r.text))};
     if(outputRequests.size>=512)throw Error('TOO_MANY_ACTIVE_REQUESTS');
     grants.enqueue(rec.sessionId,m.key,facts,r.expires);
     outputRequests.set(r.id,{release,requestId,chartEvidence,chartReady,chartSuppressed,pendingAnalysisCsv,
       csvEvent:e,id:r.id,scope:r.scope,chat:r.chat,sender:r.sender,expires:r.expires,...(opts.knowledgeService?{knowledgeOrigin:{tenant:opts.tenant,principal:r.sender,scope:r.scope,chat:r.chat}}:{})});
     const content=[{type:'text',text:r.text},{type:'text',text:marketContext},{type:'text',text:'【本轮业务日历，由宿主按飞书消息时间计算】\n'+calendar}];
     if(csvIntent||analysisCsv)content.push({type:'text',text:csvAgent.prompt+' 加载说明请调用 skill({name:"csv-export"})，不传 reference。'});
     if(!taskScope&&(!csvIntent||analysisCsv))content.push({type:'text',text:'【本轮问数选源与失败诊断】\n'+sourceInstruction(sourceContinuity.hints(rec.sessionId,facts))});
     if(facts.coverage.enabled)content.push({type:'text',text:'【本轮范围覆盖】全范围或多资产问题应优先按独立业务事实及站点拆分；每个目录/物理候选的 query_coverage 是当轮真实工具观察，不是业务覆盖证明。尝试合理不同业务概念及事实来源（身份、注册、历史状态、事件等），检查获准资产；对独立可计算单元实际执行，无法执行的说明具体证据。一次空检索、一个受限结果或非正式代理指标不能终止其他关键单元。'});
     if(chartReady)content.push({type:'text',text:'【飞书展示】单指标或多个不同单位的总量优先用指标数字。比较、构成和趋势自主选图。复杂两期归因优先用 prepare_presentation → plan_presentation 提交 analysis_model 并用 [[analysis-report]] 交付，复用已查数据。分组结果有同一指标的两列条件 SUM 时，chart 使用 type=bar、value_column=本期列、comparison_column=基期列；view=comparison 生成分组柱图，view=change 生成正负贡献图。条件聚合形式 SUM(CASE WHEN 日期列 >= $1 AND 日期列 <= $2 THEN 原指标 ELSE 0 END)，两个期间不重叠；实查日期覆盖。KPI 用 cell 与 baseline 引用本期和基期，列声明相同单位，变化和变化率由宿主计算。表格可用 primary_columns 选择最多四个主要列，其他列保留在明细。时间序列选 line，引用已查完整序列，未结束月份交由展示层标记；证明分类互斥、完整后可选 pie。普通单值只给数字和口径。金额币种来自可核验的物理字段，SQL 字面量无法证明。KPI 不重复声明已由宿主计算的变化量和变化率。报告首屏放结论、核心数字和图，区分算术贡献与因果假设，末尾集中放口径和查询证据。图表验证失败仍保留业务结果，不因展示再次查询。普通正文可用 dsh-chart，source 填写原查询返回的 request_id、label_column 和 value_column，标签与数值须来自同一回执。'});
     if(taskScope)content.push({type:'text',text:scopeInstruction(taskScope)});
     else {
       const hint=scopedPlan(r.text,r.scope,m,ctx.im.history,
         messageKey=>ctx.im.sessions.deliveredTo(key(r),messageKey)===rec.sessionId);
       if(hint?.name==='describe_table'&&/^(?:再|继续|已开|已经|权限已)/u.test(r.text)){
         content.push({type:'text',text:`【同一私聊的前序查询线索】${hint.args.schema}.${hint.args.table}。仅在符合本轮意图时沿用对象，并用本轮工具重新核验。`});
       }
     }
     audit(requestId,{stage:'request_context_creation',status:'success',started});
     await e.deliver(rec.sessionId,{mode:'followup',media:false,trigger:m,content});
     retained=true;
     mark('chat-in',{scope:r.scope,status:'delivered',trace_id:requestId});
     return {...done,sessions:[rec.sessionId]};
   }catch(error){
     retained=false;
     outputRequests.delete(r.id);
     ui.end(m.key);
     mark('chat-in',{scope:r.scope,status:'delivery-failed',trace_id:requestId,error_name:error?.name,error_code:error?.message});
     audit(requestId,{stage:'orchestrator',status:'delivery_failed',code:error?.message,error_name:error?.name,started});
     if(error?.code==='MARKET_TOOL_SCOPE_STALE'){
       const help=csvIntent?' 可直接用 /csv schema.table 导出当前可访问的全部行和列，或开启新对话后让 Agent 处理。':'';
       await e.reply('这个分析会话仍保留更新前的工具。请发送 /new 开启新对话，再重发请求。'+help,{operationId:owner+':stale:'+m.key});
       return done;
     }
     await e.reply(error?.message==='FEISHU_EVENT_EXPIRED'?'本条消息的查询凭证已过期。请重发问题，以便重新核验权限。':
       '本条消息未能进入分析会话。请稍后重发。',{operationId:owner+':failed:'+r.id});
     return done;
   }
 };
 const k=key(r),task=(queues.get(k)??Promise.resolve()).catch(()=>{}).then(run);queues.set(k,task);try{return await task}finally{if(queues.get(k)===task)queues.delete(k)}
 }finally{if(!retained)release()}
 },{prepend:true});
 mark('csv-export-startup',{status:'ready',bot:opts.bot,pid:process.pid,revision:8});
 mark('chat-reload',{status:'ready',pid:process.pid,revision:5,marketSkillPreload:'before-analysis',marketSkillReceipt:'visible',queryAuthorizationMinutes});
 mark('card-then-csv-startup',{status:'ready',pid:process.pid,revision:1});
 mark('chart-repair-startup',{status:'ready',pid:process.pid,revision:1});
 mark('analysis-csv-startup',{status:'ready',pid:process.pid,revision:1});
}
