import './offline.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { existsSync,readFileSync } from 'node:fs';
import { verifyRelease } from '../scripts/release.mjs';
import { digestTree,hash,json,root } from '../scripts/files.mjs';

const baseline=json(join(root,'tests/baseline.json'));
const {items}=verifyRelease();
assert.equal(items.length,5);
for(const {p,path,pkg} of items){
  const plugin=join(path,'plugin');
  const load=rel=>import(join(plugin,rel));
  test(p.id+' | original preset, public exports, bindings and skill files',async()=>{
    const old=baseline[p.id];
    assert.equal(p.plugin,old.plugin);
    assert.equal(hash(p.appId),old.appIdDigest);
    assert.equal(hash(readFileSync(join(plugin,'cordis.patch.yml'))),old.patch);
    assert.deepEqual(digestTree(join(path,'skills')),old.skills);
    assert.equal(Object.keys(pkg.exports).length,8);
    for(const [name,entry] of Object.entries(pkg.exports)){
      if(!entry.endsWith('.js'))continue;
      const api=await load(entry);
      assert.ok(Object.keys(api).length>0,name);
      if(name==='.')assert.equal(typeof api.apply,'function');
    }
    assert.equal(existsSync(join(plugin,'adapters/dsh/ods-guide.js')),p.binding!=='probe');
    assert.equal(existsSync(join(plugin,'packages/connectors/openmetadata/production-metadata.js')),p.binding!=='probe');
    const {querySkillTool,querySkills}=await load('adapters/dsh/query-skills.js');
    const names=querySkillTool.parameters.properties.name.enum;
    assert.ok(!names.includes('ods-postgres'));
    assert.equal(names.length,Object.keys(old.skills).filter(x=>x.endsWith('/SKILL.md')).length-1);
    for (const n of names)assert.ok(old.skills[n+'/SKILL.md']);
    assert.equal(p.preload,p.id==='market-analyst');
    assert.equal(p.requestKpis,p.id==='warehouse-analyst');
    const registry=querySkills({},path);
    await assert.rejects(registry.load({name:'csv-export',reference:'../secret'},{}),/SKILL_FILE_NOT_ALLOWED/);
  });
  test(p.id+' | event identity and original two-minute admission',async()=>{
    const {selectEvent}=await load('adapters/dsh/profile.js');
    const msg={id:'om_1',sender:{id:'ou_x'},chat:{id:'oc_c',type:'direct'},raw:{
      sender:{tenant_key:'t',sender_type:'user',sender_id:{open_id:'ou_x'}},
      message:{chat_id:'oc_c',message_id:'om_1',chat_type:'p2p',create_time:'1000'}}};
    const s={type:'message',bot:{id:'lark:'+p.appId},message:msg};
    assert.ok(selectEvent(s,'t',1001));
    assert.equal(selectEvent(s,'t',121001),null);
    assert.equal(selectEvent(s,'other',1001),null);
    assert.equal(selectEvent({...s,bot:{id:'lark:other'}},'t',1001),null);
    msg.chat.type='group';msg.raw.message.chat_type='group';
    assert.equal(selectEvent(s,'t',1001),null);
    msg.mentions={self:true};assert.equal(selectEvent(s,'t',1001).subject.type,'group');
  });
  test(p.id+' | nonrenewable lease and late report',async()=>{
    const {TurnGrants,deliveryId,executionWindowMs}=await load('packages/authorization/turn-grants.js');
    const {expiryNotice}=await load('packages/authorization/expiry-notice.js');
    const {createPresentationRuntime}=await load('packages/presentation/bot.mjs');
    let clock=0;
    const grants=new TurnGrants(()=>clock);
    const event=(type,data)=>grants.event('s',{type,data});
    const relay={id:deliveryId('s','k'),source:{kind:'im',form:'relay'}};
    grants.enqueue('s','k',{id:'m'});
    event('turn/start',{turn:1});
    clock=1500;event('user/message',relay);
    const first=grants.claim('s');
    assert.equal(executionWindowMs,1_200_000);
    assert.match(expiryNotice,/20 分钟/);
    const runtime=createPresentationRuntime({clock:()=>clock,loadPresentation:async()=>({})});
    const facts={id:'m',question:'test',deadline:first.deadline};
    for (const elapsed of [60000,600000,900000,1199999]){
      clock=1500+elapsed;
      assert.equal(grants.claim('s').deadline,1201500);
      runtime.begin('s',1,facts);
      if(elapsed===900000)runtime.begin('late',1,facts);
      assert.equal(runtime.prefersAgentAnswer('s',1,'m'),true);
    }
    clock=1201500;
    assert.throws(()=>grants.claim('s'),/FEISHU_EVENT_EXPIRED/);
    assert.equal(first.signal.aborted,true);
    for (const id of ['s','late']) assert.equal(runtime.prefersAgentAnswer(id,1,'m'),false);
    grants.drop('s');event('turn/start',{turn:2});event('user/message',relay);
    assert.throws(()=>grants.claim('s'),/NO_LIVE/);
    grants.drop('s');
  });
}
test('T09 | bound CSV outlives admission only for the original verified turn and sender',async()=>{
  const {p,path}=items[0];
  const {createCsvAgent}=await import(join(path,'plugin/adapters/feishu/csv-export.js'));
  const bot='lark:'+p.appId;
  const message={chat:{bot,ref:{type:'direct',id:'oc_one'}},sender:{id:'ou_a'},referrer:{chatId:'oc_one',messageId:'om_one'}};
  const facts={csvEvent:{message,bot:{id:bot}},id:'om_one',chat:'oc_one',sender:'ou_a',scope:'dm',rawQuestion:'导出 CSV',expires:Date.now()-1};
  const signal=new AbortController().signal;
  let deadline=Date.now()+10000,sent=0;
  const {tool}=createCsvAgent({mark:()=>{},signal,contextFor:()=>({facts,deadline,signal}),
    exportCsv:async (e,f,cmd)=>{sent++;assert.equal(f.expires,deadline);return {status:'confirmed'}}});
  const invoke=async()=>JSON.parse(await tool.execute({schema:'ods',table:'forms',columns:['count'],limit:1},{})).status;
  assert.equal(await invoke(),'confirmed');
  assert.equal(await invoke(),'already_requested');
  message.sender.id='ou_other';
  assert.equal(await invoke(),'blocked');
  message.sender.id='ou_a'; deadline=Date.now();
  assert.equal(await invoke(),'blocked');
  assert.equal(sent,1);
});
test('T10 | reload drains accepted work and refuses new events before disposal',async()=>{
  const {mountDrainingChat}=await import(join(items[0].path,'plugin/adapters/dsh/chat-lifecycle.js'));
  const states=[];
  let admit,shutdown,disposed=false;
  const ctx={[Symbol.for('cordis.root')]:{plugin:spec=>{spec.apply({});return {dispose:async()=>{disposed=true}}}},
    effect:fn=>{shutdown=fn()}};
  mountDrainingChat(ctx,(_,fn)=>{admit=fn},(key,value)=>states.push(value.status));
  const release=admit();
  const stop=shutdown();
  assert.equal(disposed,false);
  assert.equal(admit(),undefined);
  release();release();await stop;
  assert.equal(disposed,true);
  assert.deepEqual(states,['draining','drained']);
});

test('T04 | preflight and application reject mismatched identities for every binding',async()=>{
  const {validateBinding}=await import('../adapters/dsh/bindings.js');
  for(const {p} of items){
    const base='/fixture',tenant='t',appId=p.appId;
    const config=p.binding==='tenant'?{tenantKey:tenant,appId}:p.binding==='probe'?{
      app_id:appId,tenant_key:tenant,data_source_id:'data'
    }:{channels:{feishu:{accounts:{[appId]:{
      appId,enabled:true,appSecret:{provider:'feishu',source:'file'},groupSessionScope:'group_sender',
      requireMention:true,dmPolicy:'open',groupPolicy:'open'
    }}}},plugins:{entries:{'gl-data-gateway':{config:{
      baseUrl:'https://ai-chat-gateway.gl-inet.net',expectedAppId:appId,expectedTenantKey:tenant,
      tokenFile:join(base,'secrets/execution'),legacyDataSourceId:'data'
    }}}}};
    assert.equal(validateBinding(p,base,config).tenant,tenant);
    assert.throws(()=>validateBinding({...p,appId:'other'},base,config),/binding/);
  }
});
test('T09 | stop a split report at the first unconfirmed page',async()=>{
  const {deliverReport}=await import(join(items[0].path,'plugin/adapters/feishu/report-delivery.js'));
  const a={status:'done',segments:[{kind:'text',text:['a','b','c'].map(k=>'# '+k+'\n'+k.repeat(1100)).join('\n')}]};
  let sends=0;
  const result=await deliverReport(async()=>({status:++sends===1?'confirmed':'failed'}),{},a);
  assert.equal(result.status,'partial');
  assert.equal(result.confirmed,1);
  assert.equal(result.failedPage,2);
  assert.equal(sends,2);
});
if(process.env.SNAPSHOT_DIR)test('T10 | old settings, tool schemas, duplicate sources and complete 94-path map',async()=>{
  const src=process.env.SNAPSHOT_DIR;
  const paths=new Map();
  let copies=0;
  for(const {p,path,pkg} of items){
    const dir=join(src,'mcp-tools',p.plugin);
    const runtime=join(dir,'tool-runtime');
    const old=digestTree(runtime);
    for(const [name,sum] of Object.entries(old)){
      if(!paths.has(name))paths.set(name,[]);
      paths.get(name).push(sum);
    }
    for(const sub of [join(dir,'source'),join(src,p.id,'connectors')]){
      for(const [name,sum] of Object.entries(digestTree(sub))){assert.equal(old[name],sum);copies++}
    }
    const prev=json(join(runtime,'package.json'));
    for(const k of ['main','exports','dependencies','peerDependencies','dsh'])assert.deepEqual(pkg[k],prev[k]);
    const oldTools=(await import(join(runtime,'agent-tool.js'))).definitions();
    const newTools=(await import(join(path,'plugin/agent-tool.js'))).definitions();
    const schema=list=>list.map(({name,parameters})=>({name,parameters}));
    assert.deepEqual(schema(oldTools),schema(newTools));
    const oldTime=await import(join(runtime,'turn-grants.js'));
    let elapsed=0;
    const legacyGrant=new oldTime.TurnGrants(()=>elapsed);
    legacyGrant.enqueue('s','k',{});
    legacyGrant.event('s',{type:'turn/start',data:{turn:1}});
    legacyGrant.event('s',{type:'user/message',data:{id:oldTime.deliveryId('s','k'),source:{kind:'im',form:'relay'}}});
    elapsed=(p.id==='warehouse-analyst'?10:20)*60000-1;
    assert.ok(legacyGrant.claim('s'));
    elapsed++;
    assert.throws(()=>legacyGrant.claim('s'),/EXPIRED/);
    legacyGrant.drop('s');
    const oldProfile=await import(join(runtime,'profile.js'));
    const current=await import(join(path,'plugin/adapters/dsh/profile.js'));
    assert.deepEqual(oldProfile.addressedSource,current.addressedSource);
  }
  const map=json(join(root,'docs/file-map.json'));
  assert.equal(copies,288);
  assert.equal(paths.size,94);
  assert.deepEqual([...paths.keys()].sort(),map.map(x=>x.old).sort());
  for(const row of map){
    assert.equal(row.profiles,paths.get(row.old).length);
    assert.equal(row.variants,new Set(paths.get(row.old)).size);
  }
});
