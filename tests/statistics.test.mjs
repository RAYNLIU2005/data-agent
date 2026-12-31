import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {rememberGrouped,statisticsTool} from '../packages/statistics/tool.js';
import {budgetHint} from '../packages/query/analysis-guidance.js';

const python=execFileSync('python3',['-c','import sys;print(sys.executable)'],{encoding:'utf8'}).trim();
const x={request_id:'a'.repeat(32),key:'day',value:'amount'};
const y={...x,request_id:'b'.repeat(32)};
const days=Array.from({length:10},(_,i)=>'2026-11-'+String(i+1).padStart(2,'0'));
function result(values,ref=x,overrides={}) {
  return {ok:true,status:'success',business_sql_executed:true,result_shape:'grouped',truncated:false,
    truncated_cells:[],columns:['day','amount'],rows:values.map((v,i)=>[days[i],v]),request_id:ref.request_id,...overrides};
}
function scope(engine=python){
  const facts={}, controller=new AbortController(),log=[];
  const ctx={facts,turn:2,deadline:Date.now()+20000,signal:controller.signal};
  const tool=statisticsTool(()=>ctx,(_id,event)=>log.push(event),engine);
  return {facts,ctx,controller,log,run:async(operation,more={})=>JSON.parse(await tool.execute({operation,x,...more},{}))};
}
test('summary, IQR, snapshots and audit isolation',async()=>{
  const {facts,run,log}=scope();
  const r=result([1,2,3,4,5,6,7,100]);
  rememberGrouped(facts,r);
  r.rows[0][1]=9000;
  const response=await run('summary');
  assert.equal(response.status,'derived');
  assert.equal(response.result.mean,16);
  assert.equal(response.result.median,4.5);
  assert.deepEqual((await run('outliers')).result.candidate_rows,[7]);
  assert.equal(JSON.stringify(log).includes('amount'),false);
  assert.equal(JSON.stringify(log).includes(x.request_id),false);
});
test('pair by identical group key, not source order, reject partial overlap and duplicates',async()=>{
  const {facts,run}=scope();
  rememberGrouped(facts,result([1,2,3]));
  const second=result([3,1,7],y);
  second.rows.reverse();
  rememberGrouped(facts,second);
  const diff=await run('change',{y});
  assert.deepEqual(diff.evidence.y_rows,[2,1,0]);
  assert.deepEqual(diff.result.changes,[2,-1,4]);
  assert.equal(diff.result.net_change,5);
  second.rows[0][0]='extra';
  rememberGrouped(facts,second);
  assert.equal((await run('change',{y})).code,'KEY_SETS_DIFFER');
  second.rows[0][0]=days[0];
  rememberGrouped(facts,second);
  assert.equal((await run('change',{y})).code,'UNIQUE_KEYS_REQUIRED');
});
test('lag sign, sample count and real calendar continuity',async()=>{
  const {facts,run}=scope();
  const a=result([3,1,5,2,6,8]);
  const b=result([0,3,1,5,2,6],y);
  rememberGrouped(facts,a); rememberGrouped(facts,b);
  const corr=await run('correlation',{y,lag_days:1});
  assert.equal(corr.result.n,5);
  assert.ok(Math.abs(corr.result.pearson_r-1)<1e-12);
  assert.equal((await run('correlation',{y,lag_days:2})).code,'NEED_FIVE_PAIRS');
  for(const v of [a,b]){v.rows[5][0]=days[7];rememberGrouped(facts,v);}
  assert.equal((await run('correlation',{y,lag_days:1})).code,'DAILY_GAP');
});
test('trend backtests against persistence and withholds a weak estimate',async()=>{
  const {facts,run}=scope();
  rememberGrouped(facts,result([1,2,3,4,5,6,7,8,9,10]));
  const best=(await run('trend')).result;
  assert.equal(best.next_day_estimate,11);
  assert.equal(best.trend_mae,0);
  rememberGrouped(facts,result(Array(10).fill(2)));
  assert.equal((await run('trend')).result.next_day_estimate,null);
  assert.equal((await run('correlation',{y:x})).code,'CONSTANT_SERIES');
});
test('no other turn, injected expressions, missing cells, failed, partial or detail data',async()=>{
  const {facts,run}=scope();
  for(const overrides of [{ok:false},{status:'partial_success'},{result_shape:'rows'},{truncated:true},{truncated_cells:[[0,0]]}]) {
    rememberGrouped(facts,result([1,2],x,overrides));
    assert.equal((await run('summary')).code,'CURRENT_COMPLETE_GROUPED_RESULT_REQUIRED');
  }
  rememberGrouped(facts,result([null,2]));
  assert.equal((await run('summary')).code,'NUMERIC_VALUES_REQUIRED');
  assert.equal((await run('summary',{script:'unexpected'})).code,'INVALID_OPERATION');
  assert.equal((await scope().run('summary')).code,'CURRENT_COMPLETE_GROUPED_RESULT_REQUIRED');
  facts.taskScope={sample:true};
  assert.equal((await run('summary')).code,'BUSINESS_SCOPE_MISMATCH');
});
test('worker unavailable, cancellation and timeout do not publish results',async()=>{
  const {facts,ctx,controller,run}=scope('/nonexistent/isolated/python');
  rememberGrouped(facts,result([2,3]));
  assert.equal((await run('summary')).code,'STATISTICS_WORKER_UNAVAILABLE');
  ctx.deadline=Date.now();
  await assert.rejects(run('summary'),/EXPIRED/);
  controller.abort();
  await assert.rejects(run('summary'),/abort/i);
});
test('budget changes advice without changing authorization',()=>{
  assert.equal(budgetHint(100,200).seconds_remaining,0);
  assert.match(budgetHint(10000,0).advice,/停止/);
  assert.match(budgetHint(150000,0).advice,/核验/);
  assert.match(budgetHint(900000,0).advice,/信息/);
});
