import './offline.mjs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import { TurnGrants, deliveryId } from '../packages/authorization/turn-grants.js';
import { QueryLedger,retryableGatewayResult } from '../packages/query/query-flow.js';
import { QueryCoveragePlan,wideQuestion } from '../packages/query/query-coverage.js';
import { explicitAdsScope,withinAdsScope } from '../domains/marketing/ads-scope.js';
const {ChartEvidence}=await import('../packages/evidence/chart-evidence.js');
const {createPresentationRuntime}=await import('../packages/presentation/bot.mjs');
import { createAnalysisCsvTool,deliverAnalysisCsv,rememberAnalysisResult } from '../adapters/feishu/analysis-csv.js';
import { loadRegistry } from '../packages/knowledge/mapping/contracts.js';
import { resolveMapping } from '../packages/knowledge/mapping/resolver.js';
import { toolEvidence } from '../packages/presentation/presentation-status.mjs';
import { discover,render } from '../packages/connectors/gateway/gateway-client.js';
import { gatewayOrigin, gatewayTransport, localGatewayOrigin } from '../packages/connectors/gateway/endpoint.js';
import { querySqlArgs } from '../packages/connectors/gateway/query-sql.js';
import { classify, modelEfforts, policy } from '../adapters/dsh/effort.js';

const request_id='a'.repeat(32);
const args={sql:'SELECT form_name, COUNT(*) AS submissions FROM fixture.zoho GROUP BY form_name',parameters:[]};
const values=[41,23,10,9,6,4,3,1,1];
const data={ok:true,business_sql_executed:true,status:'success',request_id,result_shape:'grouped',
  truncated:false,truncated_cells:[],columns:['form_name','submissions'],rows:values.map((v,i)=>['F'+i,v])};
const chart={label_column:'form_name',value_column:'submissions',type:'pie',unit:'次',comparison_column:null,view:null};
const draft={title:'表单提交',scope:{subject:'2B 表单',objective:'提交构成',period:'2026-11',grain:'表单',definition:'脱敏回放'},
  answer:'共 98 次提交，涉及 9 张表单。',limitations:['合成回放数据'],evidence_refs:['o1'],
  datasets:[{id:'forms',observation_id:'o1',title:'按表单',columns:[{key:'form_name',label:'表单'},{key:'submissions',label:'次数',unit:'次'}],chart}]};
test('T02 | evidence captured at minute 1 remains usable at minute 15, then expires',async()=>{
  let now=60_000;
  const chartEvidence=new ChartEvidence();chartEvidence.observe(args,data);
  const runtime=createPresentationRuntime({loadPresentation:async()=>({skill:'fixture'}),clock:()=>now});
  runtime.begin('s',1,{id:'m',question:'表单提交',requestId:request_id,chartEvidence,deadline:1200000});
  runtime.capture('s',1,'query_sql',args,data);
  now=900000;
  const [prepare,plan]=runtime.definitions(()=>({id:'s',turn:1,signal:new AbortController().signal}),()=>{});
  const observed=JSON.parse(await prepare.execute({},{}));
  assert.equal(observed.observations.length,1);
  const intent={operation:'composition',intent:'aggregation_query',analysis_model:draft};
  const result=JSON.parse(await plan.execute(intent,{}));
  assert.equal(result.analysis_model.chart_count,1);
  const report=runtime.structuredReport('s',1,'m','[[analysis-report]]',true);
  assert.equal(report.status,'selected');
  const plot=report.report.components.find(c=>c.type==='chart').spec;
  assert.equal(plot.type,'pie');
  assert.deepEqual(plot.values,values);
  assert.equal(plot.values.reduce((a,b)=>a+b,0),98);
  assert.deepEqual(report.analysis.datasets[0].rows,data.rows);
  assert.equal(report.analysis.evidence[0].request_id,request_id);
  assert.equal(runtime.structuredReport('s',1,'different','[[analysis-report]]',true)?.analysis,undefined);
  now=1200000;
  await assert.rejects(prepare.execute({},{}),/NO_BOUND/);
  assert.equal(runtime.structuredReport('s',1,'m','[[analysis-report]]',true)?.analysis,undefined);
});
test('T03 | stale queue, second input, cancellation, disposal',()=>{
  let now=0;
  const g=new TurnGrants(()=>now);
  function start(n,wait=0){
    const key=String(n);
    g.enqueue('s',key,{});
    g.event('s',{type:'turn/start',data:{turn:n}});
    now+=wait;
    const e={type:'user/message',data:{source:{kind:'im',form:'relay'},id:deliveryId('s',key)}};
    g.event('s',e);return e;
  }
  start(1,120000);assert.throws(()=>g.claim('s'),/EXPIRED/);
  const relay=start(2);const second=g.claim('s');g.event('s',relay);
  assert.equal(second.signal.aborted,true);assert.throws(()=>g.claim('s'));
  start(3);const third=g.claim('s');g.event('s',{type:'turn/end',data:{turn:3}});
  assert.equal(third.signal.aborted,true);assert.throws(()=>g.claim('s'));
});
test('T06 | only the exact compound ads request receives the scoped projection',()=>{
  const q='核验 dws.dws_ads_daily 的日期、渠道、曝光、点击字段与CTR口径，按渠道汇总2026-11-01至2026-11-30的曝光和点击，并附一条只含这四个字段的明细样例';
  const scope=explicitAdsScope(q);
  assert.ok(scope);
  const sample={schema:scope.schema,table:scope.table,columns:scope.fields,limit:1};
  assert.equal(withinAdsScope(scope,'read_rows',sample).limit,1);
  assert.equal(withinAdsScope(scope,'read_rows',{...sample,limit:2}),null);
  assert.equal(withinAdsScope(scope,'read_rows',{...sample,columns:['cost_raw']}),null);
  assert.equal(withinAdsScope(scope,'summarize_ads_daily',{}),null);
  assert.equal(withinAdsScope(scope,'query_sql',{}),null);
  assert.deepEqual(scope.expected,['describe_table','read_rows']);
  for (const text of [q+'不要查询',q.replace('点击字段','费用字段'),q.replace('dws.','ods.'),'整理本月订单'])assert.equal(explicitAdsScope(text),undefined);
});
test('T07 | one executed asset cannot establish all-platform coverage',()=>{
  const coverage=new QueryCoveragePlan(wideQuestion('全平台新增会员'));
  coverage.observe('list_authorized_objects',{}, {ok:true,items:[{schema:'ods',object_name:'yotpo'}]});
  coverage.observe('query_sql',{sql:'SELECT COUNT(*) FROM ods.yotpo'},data);
  const result=coverage.snapshot();
  assert.equal(result.assets[0].state,'EXECUTED'); assert.equal(result.coverage,'not_verified');
  assert.equal(resolveMapping(loadRegistry(),{mode:'resolve_mapping',query:'ZohoFormSubmission'}).status,'NO_VISIBLE_MAPPING');
  assert.equal(resolveMapping(loadRegistry(),{mode:'resolve_mapping',query:'2B'}).status,'UNKNOWN_ID');
});
test('T08 | concurrent reuse, one bounded retry, refusal is terminal',async()=>{
  const ledger=new QueryLedger();let attempts=0;
  const run=()=>ledger.run('query',args,async()=>{attempts++;return {ok:false,status:'timeout'}},{canRetry:retryableGatewayResult});
  const first=run();assert.equal(run().reused,true); await first.result;
  await run().result;assert.equal(run().reused,true);assert.equal(attempts,2);
  assert.equal(retryableGatewayResult({ok:false,status:'denied'}),false);
  assert.equal(toolEvidence('query_sql',{ok:false,status:'denied',http_status:403}).status,'denied');
  assert.throws(()=>querySqlArgs({}),/./);
});
test('T08 | authorized object discovery requires a verified gateway receipt',async()=>{
  const fake=async()=>new Response(JSON.stringify({request_id,items:[{schema:'ods',object_name:'forms'}]}),{status:200});
  const result=await discover({chat_type:'p2p'},'tenant','dummy',fake);
  assert.equal(render(result).receipt.ok,true);
  delete result.json.request_id;
  assert.equal(render(result).receipt.ok,false);
});
test('loopback Gateway routes discovery and SQL to the same destination and rejects redirects',async()=>{
  const calls=[];
  const send=gatewayTransport(localGatewayOrigin,async(url,options)=>{calls.push([url,options]);});
  for(const route of ['/api/sql-authorized-objects','/api/sql-executions']){
    await send(gatewayOrigin+route,{redirect:'follow',headers:{Authorization:'Bearer fixture'}});
    assert.equal(calls.at(-1)[0],localGatewayOrigin+route);
    assert.equal(calls.at(-1)[1].redirect,'error');
  }
  assert.throws(()=>send('https://example.invalid/api/sql-executions',{}));
  assert.equal(calls.length,2);
});
test('T09 | reject partial or changed data and unverified chart units',()=>{
  const evidence=new ChartEvidence();
  const spec={type:'pie',labels:data.rows.map(r=>r[0]),values,unit:'次',source:{request_id,label_column:'form_name',value_column:'submissions'}};
  evidence.observe(args,{...data,truncated:true});
  assert.equal(evidence.verify(spec).request_id,undefined);
  evidence.observe(args,data);
  assert.equal(evidence.verify(spec).request_id,request_id);
  for(const change of [{values:[42,...values.slice(1)]},{unit:'HKD'},{unit:'USD'}])assert.equal(evidence.verify({...spec,...change}).request_id,undefined);
});
test('T09 | only same-turn complete CSV cells, one send per receipt, no send on failed report',async()=>{
  const facts={analysisResults:new Map(),pendingAnalysisCsv:new Map()};
  const signal=new AbortController().signal;
  const tool=createAnalysisCsvTool({contextFor:()=>({facts,signal})});
  const run=async()=>JSON.parse(await tool.execute({request_id},{}));
  assert.equal((await run()).code,'ANALYSIS_RESULT_NOT_FOUND');
  rememberAnalysisResult(facts.analysisResults,args,{...data,truncated_cells:[1]});
  assert.equal((await run()).code,'ANALYSIS_CELLS_TRUNCATED');
  rememberAnalysisResult(facts.analysisResults,args,data);
  assert.equal((await run()).status,'queued');await run();
  let sent=0;
  const deliver=status=>deliverAnalysisCsv({report:{status},request:facts,exportCsv:async()=>{sent++;return {status:'confirmed'}},signal,onResult:()=>{}});
  await deliver('failed');assert.equal(sent,0);
  await run();await run();await deliver('confirmed');await deliver('confirmed');assert.equal(sent,1);
});
test('T02 | a copied outbound activity cannot send after the original deadline',async()=>{
  const {withDeadline,deliveryExpired,transportSignal}=await import('../packages/authorization/delivery-window.js');
  const end=Date.now()-1;
  const card={...withDeadline({title:'fixture'},end)};
  assert.equal(deliveryExpired(card,end-1),false);
  assert.equal(deliveryExpired(card,end),true);
  assert.equal(transportSignal(card).aborted,true);
  assert.equal(JSON.stringify(card),'{"title":"fixture"}');
  assert.equal(deliveryExpired({title:'expiry notice'}),false);
});


test('DSH model routing uses only reasoning effort declared by the adapter', async () => {
  for (const supported of [[], ['high', 'max']]) {
    const signal = new AbortController().signal;
    const llm = {
      async resolveModelInfo(provider, model) {
        assert.equal(provider, 'glinet');
        assert.equal(model, 'gpt-6.2-sol');
        return supported.length ? {reasoning:{efforts:supported.map(id=>({id}))}} : {};
      },
      async *stream(options) {
        assert.equal(options.reasoningEffort, supported.length ? 'max' : undefined);
        yield {type:'block-end',block:{type:'text',text:'{"level":"high","team":false}'}};
        yield {type:'finish',reason:{kind:'stop'}};
      }
    };
    const efforts = await modelEfforts(llm, signal);
    assert.deepEqual(efforts, supported);
    const decision = await classify({llm}, 'im-fixture', '测试', signal, efforts);
    assert.equal(decision.source, 'model');
    let selection = {provider:'glinet',model:'gpt-6.2-sol',reasoningEffort:'max'};
    const agent = {session:{id:'im-fixture'},model:{current:()=>selection,select:value=>{selection=value;}}};
    const routing = policy({isEnabled:()=>false,setEnabled:async()=>{}}, ()=>{});
    await routing.init(agent);
    assert.equal(selection.reasoningEffort, undefined);
    routing.start(agent, 1, {...decision,supported:efforts}, 'msg');
    // The DSH loop reads model.current() immediately after emitting inbox/claimed.
    assert.equal(selection.reasoningEffort, supported.length ? 'high' : undefined);
    await routing.end(agent, 1);
    assert.equal(selection.reasoningEffort, supported.length ? 'max' : undefined);
  }
});
