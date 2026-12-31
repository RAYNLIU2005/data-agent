import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync,rmSync,writeFileSync,mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { parseSpec, local, nextSlot, latestSlot } from '../packages/scheduling/calendar.js';
import { binding } from '../packages/scheduling/report.js';
import { openStore, isSchedule, scopeKey } from '../packages/scheduling/store.js';
import { mountScheduling } from '../adapters/dsh/scheduling.js';
import { feishuSessionTitle } from '../adapters/feishu/session-title.js';

const now=Date.parse('2027-01-01T00:00:00Z'), due=now+3600000;
const allowed=()=>true;
const fake=async()=>({status:'confirmed'});
function fixture(t) {
  const state=mkdtempSync(join(tmpdir(),'ds-'));
  const db=openStore(state);
  let msg=0;
  const input={scope:'user',destination:'private'};
  const run=(text,over={},time=now)=>db.handle({...input,message:String(++msg),text,...over},time);
  const create=(text='每天9点查昨日订单')=>{
    const draft=run(text).text;
    const key=draft.match(/确认 ([a-f0-9]{12})/)?.[1];
    assert.ok(key,draft);
    assert.match(run('确认 '+key).text,/运行中/);
    return key;
  };
  t.after(()=>{db.close();rmSync(state,{recursive:true,force:true});});
  return {state,db,run,create};
}

test('Beijing calendar rolls over and skips nonexistent month days',()=>{
  const spec=parseSpec('每月31号 下午2点30分 销量');
  assert.equal(local(nextSlot(spec,Date.parse('2027-02-01'))),'2027-03-31 14:30');
  assert.equal(local(latestSlot(spec,Date.parse('2027-03-30'))),'2027-01-31 14:30');
  assert.equal(local(nextSlot(parseSpec('每周一 09:00 订单'),now)),'2027-01-04 09:00');
  for (const s of ['每天25点查询','每天09:65 订单','每月32日9点销量','每周一9点']) assert.equal(parseSpec(s),undefined);
  assert.equal(isSchedule('上个月每天的订单量是多少'),false);
});

test('draft expiry, scoped confirmation, replay and management',t=>{
  const {run,create}=fixture(t);
  const msg={message:'replay'};
  const draft=run('每天9点订单',msg).text.split(' ')[0];
  assert.deepEqual(run('每天9点订单',msg),{});
  assert.match(run('确认 '+draft,{scope:'other'}).text,/没有/);
  assert.match(run('确认 '+draft,{},now+601000).text,/没有/);
  const key=create();
  assert.match(run('详情 '+key,{scope:'other'}).text,/没有/);
  assert.match(run('暂停 '+key).text,/已暂停/);
  assert.match(run('恢复 '+key).text,/运行中/);
  const next=run('修改 '+key+' 每周二 10:00 销售额').text.split(' ')[0];
  assert.match(run('确认 '+next).text,/每周二/);
  assert.equal(run('执行 '+key).question,'销售额');
  assert.match(run('确认删除 '+key).text,/定时任务 · 北京/);
  run('删除 '+key);
  assert.match(run('确认删除 '+key).text,/已删除/);
  assert.match(run('我的定时任务').text,/没有/);
});

test('one delivery after restart, parallel pollers, no blind retry on unknown outcome',async t=>{
  const {state,create,db,run}=fixture(t);
  const key=create();
  const second=openStore(state);
  t.after(()=>second.close());
  let count=0;
  const send=async()=>{count++;throw Error('uncertain');};
  await db.tick(send,allowed,()=>due-1);
  assert.equal(count,0);
  await Promise.all([db,second].map(x=>x.tick(send,allowed,()=>due)));
  assert.equal(count,1);
  assert.match(run('历史 '+key).text,/UNCERTAIN/);
  await second.tick(send,allowed,()=>due+86400000*5+3600000);
  assert.equal(count,1);
  assert.match(run('历史 '+key).text,/MISSED/);
});

test('draft and paused tasks cannot schedule sends',async t=>{
  const {db,run,create}=fixture(t);
  run('每天9点销量');
  run('暂停 '+create());
  let count=0;
  await db.tick(async()=>{count++;},allowed,()=>due);
  assert.equal(count,0);
});

for(const [value,status] of [[5,'QUIET'],[5.006,'CONFIRMED'],[null,'DENIED']]) {
  test('authorized aggregate threshold '+status,async t=>{
    const {db,run,create,state}=fixture(t);
    const key=create('每天9点 自动报告 订单 仅当 取消率 > 5 % 告警');
    const task={id:key,version:1,scope:'user',destination:'private'};
    const token=binding(task,due);
    const folder=join(state,'approved-reports');
    mkdirSync(folder);
    writeFileSync(join(folder,token+'.json'),JSON.stringify({authorized:value!==null,complete:true,
      source:'订单',binding:token,period:'昨日',expires:due+300000,metrics:[{name:'取消率',unit:'%',value}]}),{mode:0o600});
    const sent=[];
    await db.tick(async (where,text)=>{sent.push([where,text]);return fake();},allowed,()=>due);
    assert.match(run('历史 '+key).text,new RegExp(status));
    assert.equal(sent.length,status==='CONFIRMED'?1:0);
    if (sent.length) assert.match(sent[0][1],/5.01%/);
    if (status==='DENIED') assert.match(run('详情 '+key).text,/已暂停/);
  });
}

test('missing authorized source waits then records no data without publishing',async t=>{
  const {db,run,create}=fixture(t);
  const key=create('每天9点 自动报告 销售');
  let sends=0;
  for(const at of [due,due+900000]) await db.tick(async()=>{sends++;},allowed,()=>at);
  assert.equal(sends,0);
  assert.match(run('历史 '+key).text,/NO_DATA/);
});

test('DSH without a transport fails closed, keeps ordinary chat and titles',async t=>{
  const {state}=fixture(t);
  const clean=[];
  const ctx={im:{},effect:fn=>clean.push(fn())};
  const opts={tenant:'t',bot:'lark:test',state};
  const life=new AbortController();
  const handler=mountScheduling(ctx,opts,()=>{},()=>()=>{},life);
  t.after(()=>Promise.all(clean.map(f=>f())));
  assert.equal(handler({text:'普通问题'}),undefined);
  assert.match(handler({text:'每天9点订单'}).text,/宿主/);
  ctx.im={chat:()=>{},send:fake};
  const r={id:'m',scope:'dm',chat:'c',sender:'s',text:'每天9点订单'};
  const dest={bot:opts.bot,ref:{id:'c',type:'direct'},key:opts.bot+'|c'};
  assert.match(handler(r,{...dest,bot:'other'}).text,/身份/);
  assert.match(handler(r,dest).text,/确认/);
  assert.notEqual(scopeKey(opts,r),scopeKey({...opts,tenant:'other'},r));
  const title=await feishuSessionTitle({bot:{},message:{sender:{name:'测试用户'}}},r,'订单日报',life.signal,true);
  assert.equal(title.title,'⏰ 测试用户 · 订单日报');
});

test('operator handoff pins approved data to a task version and exact due time',async t=>{
  const state=mkdtempSync(join(tmpdir(),'publisher-'));
  const store=openStore(state);
  t.after(()=>{store.close();rmSync(state,{recursive:true,force:true});});
  const ts=Date.now();
  const scope=JSON.stringify(['tenant','bot','dm','room','owner']);
  const input={scope,destination:'bot|room',message:'draft',text:'每天'+local(ts).slice(-5)+' 自动报告 日报'};
  const key=store.handle(input,ts-120000).text.slice(0,12);
  store.handle({...input,text:'确认 '+key,message:'confirm'},ts-120000);
  const cli=(action,token='',data={})=>spawnSync(process.execPath,['scripts/scheduled-report.mjs',action,state,key,token],
    {encoding:'utf8',input:JSON.stringify(data)});
  const meta=JSON.parse(cli('inspect').stdout);
  assert.equal(meta.sender,'owner');
  const report={binding:meta.binding,complete:true,authorized:true,source:'订单',period:'昨日',
    expires:ts+300000,metrics:[{name:'销量',unit:'件',value:42}]};
  assert.notEqual(cli('publish','other',report).status,0);
  assert.equal(cli('publish',meta.binding,report).status,0);
  const deliveries=[];
  await store.tick(async(where,body)=>{deliveries.push([where,body]);return fake();},allowed,()=>ts);
  assert.equal(deliveries[0][0],'bot|room');
  assert.match(deliveries[0][1],/42.00件/);
});

test('DSH timer delivers once into original thread, rejects a different tenant and stops on disposal',async t=>{
  const state=mkdtempSync(join(tmpdir(),'timer-'));
  t.after(()=>rmSync(state,{recursive:true,force:true}));
  t.mock.timers.enable({apis:['Date','setInterval'],now:due-30000});
  const disposers=[], sent=[];
  const bot='lark:demo';
  const destination={bot,key:bot+'|oc_room#om_root',ref:{type:'thread',id:'oc_room#om_root',rootMessageId:'om_root',parent:{type:'group',id:'oc_room'}}};
  const ctx={effect:fn=>disposers.push(fn()),im:{chat:key=>key===destination.key?destination:null,
    send:async (...args)=>{sent.push(args);return fake();}}};
  const mount=tenant=>mountScheduling(ctx,{tenant,bot,state},()=>{},()=>()=>{},new AbortController());
  const handle=mount('A');
  const r={id:'om_root',scope:'group',chat:'oc_room',sender:'ou_owner',text:'每天9点昨日销售'};
  const key=handle(r,destination).text.slice(0,12);
  handle({...r,id:'om_confirm',text:'确认 '+key},destination);
  await disposers.pop()();
  mount('B');
  t.mock.timers.tick(30000);
  await disposers.pop()();
  assert.equal(sent.length,0);
  mount('A');
  t.mock.timers.tick(30000);
  await new Promise(resolve=>setImmediate(resolve));
  t.mock.timers.tick(30000);
  await disposers.pop()();
  t.mock.timers.tick(86400000);
  assert.equal(sent.length,1);
  assert.equal(sent[0][0],destination.key);
  assert.match(sent[0][1],new RegExp('执行 '+key));
  assert.equal(sent[0][2].operationId,'data-agent:'+key+':'+due);
});
