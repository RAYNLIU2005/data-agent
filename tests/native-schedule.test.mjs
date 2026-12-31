import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {openStore,scopeKey} from '../packages/scheduling/store.js';
import {executionContext} from '../packages/scheduling/context.js';
import {hostCapabilities,nativeSchedule} from '../adapters/dsh/native-schedule.js';
import {publishScheduled} from '../adapters/feishu/scheduled-publisher.js';

const now=Date.parse('2027-01-01T00:00:00Z'),slot=now+3600000;
const opts={tenant:'t',bot:'lark:test'};
const r={scope:'group',chat:'oc_g',sender:'ou_u'};
const thread=root=>({key:opts.bot+'|oc_g#'+root,bot:opts.bot,ref:{type:'thread',id:'oc_g#'+root,
  parent:{type:'group',id:'oc_g'},rootMessageId:root}});
const a=thread('om_a'),b=thread('om_b');
const signal=new AbortController().signal;
const ok=()=>true;
function fixture(t,provider='local'){
  const state=mkdtempSync(join(tmpdir(),'native-'));
  const db=openStore(state);
  let n=0;
  const run=(text,dest=a)=>db.handle({text,message:String(++n),scope:scopeKey(opts,r,dest),destination:dest.key,provider},now);
  const key=run('每天9点订单').text.slice(0,12);
  t.after(()=>{db.close();rmSync(state,{recursive:true,force:true});});
  return {state,db,run,key};
}

test('same creator in another topic cannot operate, discover, or run a task',t=>{
  const {run,key}=fixture(t);
  assert.match(run('确认 '+key,b).text,/没有/);
  assert.match(run('确认 '+key).text,/运行中/);
  for(const op of ['详情','执行','暂停','恢复','历史','删除','确认删除','修改'])
    assert.match(run(op+' '+key,b).text,/没有/);
  assert.match(run('我的定时任务',b).text,/没有/);
  assert.match(run('详情 '+key).text,/运行中/);
  assert.throws(()=>scopeKey(opts,r,{ref:{type:'group'}}),/UNVERIFIED/);
  const ctx=executionContext({id:key,scope:scopeKey(opts,r,a),destination:a.key,version:1},slot);
  assert.deepEqual(ctx.principal,{kind:'group',id:'oc_g'});
  assert.equal(ctx.root,'om_a');
  assert.equal(ctx.sqlEligibility,'BLOCKED_NO_DELEGATION');
});

test('legacy group rows cannot resume implicitly on restart',t=>{
  const {state,db}=fixture(t);
  const scope=JSON.stringify(['t',opts.bot,'group','oc_g','ou_u']);
  const input={text:'每天9点订单',message:'old',destination:a.key,scope};
  const key=db.handle(input,now).text.slice(0,12);
  db.handle({...input,message:'old2',text:'确认 '+key},now);
  const other=openStore(state);
  other.close();
  const raw=new DatabaseSync(join(state,'scheduling','tasks.sqlite'));
  assert.equal(JSON.parse(raw.prepare('SELECT body FROM tasks WHERE id=?').get(key).body).status,'待重新确认');
  raw.close();
});

test('RC2 sync pins session and revisions, requires a matching delivery before publishing once',async t=>{
  const {db,run,key}=fixture(t,'native');
  let entry,creates=0,calls=0,deleted=false,edits=0;
  const service={
    async create(req){
      creates++;
      assert.equal(req.timing.cron.expression,'0 9 * * *');
      assert.equal(req.target.create.agentPreset,'clock');
      assert.ok(!req.prompt.includes('订单'));
      return entry={...req,kind:'cron',expression:'0 9 * * *',timeZone:'Asia/Shanghai',id:'sched',updatedAt:'v1',
        target:{...req.target,sessionId:'session'},status:'active'};
    },
    view:async()=>entry,history:async()=>{},
    async edit(req){
      assert.equal(req.expectedUpdatedAt,entry.updatedAt);
      if (req.action==='delete') return {deleted:deleted=true};
      edits++;
      return entry={...entry,status:req.patch.active?'active':'paused',updatedAt:'rev'+edits};
    }
  };
  const adapter=nativeSchedule({schedule:service},'clock','/work');
  const sync=()=>db.syncNative(adapter,ok,signal);
  const tick=()=>db.tick(async()=>{calls++;return {status:'confirmed'};},ok,()=>slot);
  run('确认 '+key);
  await tick(); await sync(); await tick();
  assert.equal(calls,0);
  entry.lastDelivery={messageId:'m',scheduledAt:new Date(slot).toISOString(),targetSessionId:'wrong'};
  await sync(); await tick(); assert.equal(calls,0);
  entry.target={kind:'session',sessionId:'session'};
  entry.lastDelivery.targetSessionId='session';
  await sync();await tick();await sync();await tick();
  assert.equal(calls,1);assert.equal(creates,1);
  run('暂停 '+key);await sync();assert.equal(entry.status,'paused');
  run('恢复 '+key);await sync();assert.equal(entry.status,'active');
  run('删除 '+key);run('确认删除 '+key);await sync();assert.ok(deleted);
  assert.match(run('我的定时任务').text,/没有/);
});
test('native creation of unknown outcome is never repeated or dispatched locally',async t=>{
  const {db,run,key}=fixture(t,'native');
  run('确认 '+key);
  let calls=0;
  for(let i=0;i<2;i++) await db.syncNative(async()=>{calls++;throw Error('timeout');},ok,signal);
  await db.tick(async()=>{calls++;},ok,()=>slot);
  assert.equal(calls,1);
  assert.match(run('详情 '+key).text,/同步失败/);
  assert.equal(hostCapabilities({}).native,false);
});

test('pause propagates abort and partial receipts stay distinct',async t=>{
  const {db,run,key}=fixture(t);
  run('确认 '+key);
  let aborted=false;
  await db.tick(async(k,text,id,job)=>{
    run('暂停 '+key);
    aborted=job.signal.aborted && !job.valid();
    return {status:'partial',message_ids:['om_first']};
  },ok,()=>slot);
  assert.ok(aborted);
  assert.match(run('历史 '+key).text,/PARTIAL/);
});

test('card publisher requires active authorization, exact target and final recheck',async()=>{
  const context=executionContext({scope:scopeKey(opts,r,a),id:'task',version:1,destination:a.key},slot);
  let count=0,approved=false;
  const ctx={get:()=>({authorize:async()=>approved}),im:{chat:()=>a,bot:()=>({id:opts.bot,adapterName:'lark',
    sendPayload:async(payload,target,params)=>{
      assert.equal(payload.msg_type,'interactive');
      assert.equal(target.chat.id,a.ref.id);
      assert.equal(params.quote,'om_a');count++;return {id:'om_card'};
    }})}};
  const publish=(dest=a,valid=ok)=>publishScheduled(ctx,dest.key,'报告','op',context,signal,true,valid);
  assert.equal((await publish()).status,'failed');
  approved=true;
  assert.equal((await publish(b)).status,'failed');
  assert.equal((await publish(a,()=>false)).status,'cancelled');
  assert.equal((await publish()).status,'confirmed');
  assert.equal(count,1);
});

test('external edits prevent both dispatch and destructive changes',async t=>{
  const {db,run,key}=fixture(t,'native');
  let entry,edits=0,sends=0;
  const service={
    async create(req){
      return entry={...req,id:'sched',updatedAt:'v1',kind:'cron',expression:'0 9 * * *',
        timeZone:'Asia/Shanghai',status:'active',target:{...req.target,sessionId:'session'}};
    },
    view:async()=>entry,history:async()=>{},edit:async()=>{edits++;}};
  const sync=()=>db.syncNative(nativeSchedule({schedule:service},'clock','/work'),ok,signal);
  run('确认 '+key);
  await sync();
  entry.updatedAt='v2';
  entry.lastDelivery={targetSessionId:'session',messageId:'tick',scheduledAt:new Date(slot).toISOString()};
  await sync();
  await db.tick(async()=>{sends++;},ok,()=>slot);
  assert.match(run('详情 '+key).text,/同步失败/);
  run('删除 '+key);run('确认删除 '+key);
  await sync();
  assert.equal(edits,0);
  assert.equal(sends,0);
});

test('host timeout releases the poller without retrying ambiguous creation',async t=>{
  const {db,run,key}=fixture(t,'native');
  run('确认 '+key);
  const control=new AbortController();
  const sync=db.syncNative(()=>new Promise(()=>{}),ok,control.signal);
  control.abort();
  await sync;
  assert.match(run('详情 '+key).text,/同步失败/);
});
