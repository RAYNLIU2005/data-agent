import './offline.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {TurnGrants} from '../packages/authorization/turn-grants.js';
import {openStore,scopeKey} from '../packages/scheduling/store.js';
import {executionContext} from '../packages/scheduling/context.js';
import {verifyConfirmation} from '../adapters/feishu/scheduled-identity.js';
import {createWarehouseLookup} from '../packages/connectors/gateway/gateway-client.js';
const {createScheduledAnalyst}=await import('../dist/query-agent-test/plugin/adapters/dsh/scheduled-analyst.js');

const now=Date.parse('2027-01-01T00:00:00Z'),slot=now+3600000;
const opts={tenant:'t',bot:'lark:cli_test'};
const user={scope:'group',chat:'oc_g',sender:'ou_creator'};
const chat={key:opts.bot+'|oc_g#om_root',bot:opts.bot,ref:{id:'oc_g#om_root',type:'thread',
  rootMessageId:'om_root',parent:{id:'oc_g',type:'group'}}};
const task={scope:scopeKey(opts,user,chat),destination:chat.key,provider:'native',version:1,
  confirmation:'om_confirm',confirmedDraft:'123456abcdef',id:'123456abcdef',spec:{analyze:true,question:'昨日订单量'}};
const context=executionContext(task,slot);

test('analysis needs explicit native opt-in and verified confirmation, denies pause the task',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'agent-slot-'));
  const db=openStore(dir);
  t.after(()=>{db.close();rmSync(dir,{recursive:true,force:true});});
  let n=0;
  const run=(text,analysisEnabled=true,provider='native')=>db.handle({text,analysisEnabled,provider,
    message:'om_'+(++n),scope:task.scope,destination:task.destination},now).text;
  const question='每天9点 自动分析 昨日订单量';
  assert.match(run(question,false),/未启用/);
  assert.match(run(question,true,'local'),/未启用/);
  const draft=run(question);
  assert.match(draft,/到点查数/);
  const id=draft.slice(0,12);
  assert.match(run('确认 '+id,false),/未生效/);
  assert.match(run('确认 '+id),/运行中/);
  const signal=new AbortController().signal;
  await db.syncNative(async()=>({link:{id:'test'},receipt:{scheduledAt:new Date(slot).toISOString(),
    targetSessionId:'clock',messageId:'tick'}}),()=>true,signal);
  let seen;
  await db.tick(async(k,text,op,job)=>{seen=job.task;return {status:'denied'};},()=>true,()=>slot);
  assert.equal(seen.confirmation,'om_5');
  assert.equal(seen.confirmedDraft,id);
  assert.match(run('历史 '+id),/DENIED/);
  assert.match(run('详情 '+id),/已暂停/);
});

test('a scheduled permit is single use, isolated, abortable and capped at the original deadline',()=>{
  let clock=0;
  const grants=new TurnGrants(()=>clock);
  const begin=(s,id,kind='schedule')=>{
    grants.event(s,{type:'turn/start',data:{turn:1}});
    grants.event(s,{type:'user/message',data:{id,source:{kind}}});
  };
  for (const [i,mode] of ['foreign','expired','abort','mixed','wrong-kind'].entries()){
    const sid='session-'+i,id='message-'+i,ctrl=new AbortController();
    const cleanup=grants.enqueueScheduled(sid,id,{scheduled:{},confirmation:'om_confirm',expires:clock+500},
      ctrl.signal,()=>true,()=>{});
    if(mode==='foreign'){
      begin('session-other',id);
      assert.throws(()=>grants.claim('session-other'));
    }
    begin(sid,id,mode==='wrong-kind'?'im':'schedule');
    if(mode!=='wrong-kind'){
      clock+=499;
      const permit=grants.claim(sid);
      if(mode==='abort'){ctrl.abort();assert.ok(permit.signal.aborted);}
      else if(mode==='mixed') grants.event(sid,{type:'user/message',data:{id,source:{kind:'user'}}});
      else clock++;
    }
    assert.throws(()=>grants.claim(sid));
    cleanup();begin(sid,id);
    assert.throws(()=>grants.claim(sid));grants.drop(sid);
  }
});

test('confirmation revalidation checks exact sender, tenant, topic, draft and current membership',async()=>{
  const m={message_id:'om_confirm',chat_id:'oc_g',root_id:'om_root',msg_type:'text',
    sender:{id:'ou_creator',sender_type:'user',tenant_key:'t'},body:{content:JSON.stringify({text:'确认 '+task.id})}};
  let member='ou_creator';
  const send=async url=>({ok:true,json:async()=>({code:0,tenant_access_token:'fixture',
    data:url.includes('/messages/')?{items:[m]}:url.includes('page_token')?{items:[{member_id:member}]}:
      {items:[],has_more:true,page_token:'next'}})});
  const check=(c=context)=>verifyConfirmation(c,task,()=>'',new AbortController().signal,send);
  assert.ok(await check());
  for(const patch of [{tenant:'other'},{creator:'ou_other'},{root:'om_other'}])
    assert.equal(await check({...context,...patch}),false);
  member='ou_other';assert.equal(await check(),false);
  member='ou_creator';m.deleted=true;assert.equal(await check(),false);
  m.deleted=false;m.body.content='{"text":"确认 111111111111"}';assert.equal(await check(),false);
});

test('RC2 event replay binds gateway provenance, current ACL and original thread to one run',async()=>{
  for(const mode of ['success','revoked','no-evidence','left','mixed','dm']){
    const grants=new TurnGrants(),admitted=new Set(),requests=[],cards=[];
    const dm=mode==='dm';
    const c=dm?executionContext({...task,scope:scopeKey(opts,{...user,scope:'dm'}),destination:opts.bot+'|oc_g'},slot):context;
    const target=dm?{bot:opts.bot,key:c.destination,ref:{type:'direct',id:'oc_g'}}:chat;
    let checks=0,finished=false;
    const lookup=createWarehouseLookup({app:'cli_test',tenant:'t',getToken:()=>'fixture',
      send:async(url,init)=>{
        const body=JSON.parse(init.body);requests.push(body.feishu_context);
        const items=mode==='revoked' && finished?[]:[{schema:'fixture',object_name:'orders'}];
        return Response.json({request_id:'a'.repeat(32),...(body.sql?{rows:[[2]],columns:['n']}: {items})});
      }});
    const bot={id:opts.bot,adapterName:'lark',sendPayload:async(...args)=>{cards.push(args);return {id:'om_sent'};}};
    const controller={create:async()=>{},resolveAgent:async sid=>{
      const emit=(type,data)=>grants.event(sid,{type,data});
      return {agent:{session:{id:sid},followup(message){
        emit('turn/start',{turn:1});emit('user/message',message);
      },async whenIdle(){
        const {facts,signal}=grants.claim(sid);
        if (mode==='no-evidence') await lookup(facts,signal,'list_authorized_objects',{});
        else await lookup(facts,signal,'query_sql',{sql:'SELECT COUNT(*) AS n FROM fixture.orders',parameters:[]});
        if(mode==='mixed') emit('user/message',{id:'foreign',source:{kind:'user'}});
        emit('assistant/message',{turn:1,message:{content:[{type:'text',text:'昨日订单量 2.00'}]}});
        emit('turn/end',{turn:1,reason:{kind:'completed'}});finished=true;
      }}};
    }};
    const run=createScheduledAnalyst({ctx:{get:()=>controller,im:{chat:()=>target,bot:()=>bot}},opts:{...opts,lookup},
      admitted,grants,install(){},auditSkills(){},display:{attach(){}},sourceContinuity:{hints:()=>[]},
      presentation:{drop(){},structuredReport:()=>null},audit(){},analyst:{preset:'restricted'},
      explicitAdsScope:()=>undefined,verify:async()=>++checks===1 || mode!=='left'});
    const result=await run({task,context:c,operationId:'op',signal:new AbortController().signal,valid:()=>true});
    assert.ok(requests.length>=(mode==='no-evidence'?2:3),mode+' '+JSON.stringify(result));
    for(const req of requests)assert.deepEqual(req,{chat_id:'oc_g',sender_open_id:'ou_creator',app_id:'cli_test',
      message_id:'om_confirm',chat_type:dm?'p2p':'group'});
    if(mode==='success'||dm){
      assert.equal(result.status,'confirmed');
      assert.equal(cards[0][2].quote,dm?undefined:'om_root');
    }else assert.equal(cards.length,0,mode);
    assert.equal(grants.pending.size+grants.turns.size+admitted.size,0);
  }
});
