import './offline.mjs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {realpathSync,mkdtempSync,cpSync,rmSync,readFileSync} from 'node:fs';
import {profiles,root} from '../scripts/files.mjs';

const expectedTools=['connection_info','list_authorized_objects','list_schemas','list_tables','describe_table',
  'read_rows','query_sql','openmetadata_search_tables','openmetadata_describe_table','business_ontology',
  'prepare_presentation','plan_presentation','export_csv','export_analysis_csv','skill'].sort();

function harness(p,work,skills){
  const handlers=new Map(), definitions=new Map(),dispose=[];
  let bound,delivered,view,record,title;
  const attached=new Set();
  const workspace={title:p.label,accounts:id=>attached.has(id),attachSession:async id=>{attached.add(id);}};
  const workspacePaths=new Set();
  const services={
    workspaceRegistry:{create:async(cwd,name)=>{assert.equal(name,p.label);workspacePaths.add(cwd);return workspace;},list:()=>[workspace]},
    sessionTitle:{get:()=>title,rename:(session,value)=>{assert.equal(session.id,'im-fixture');title={title:value};}}
  };
  const registry={
    getAll:()=>[...definitions.values()],
    register(def){definitions.set(def.name,def);return ()=>definitions.delete(def.name);},
    restrict:()=>()=>{},setHosts:scope=>(view=scope).include({get:name=>definitions.get(name)})
  };
  const bot={id:'lark:'+p.appId,adapterName:'lark',api:{answer:async(method,path,{params})=>{
    assert.equal(method,'GET');assert.equal(path,'/contact/v3/users/ou_test');
    assert.deepEqual(params,{user_id_type:'open_id'});
    return {user:{open_id:'ou_test',name:'测试同事'}};
  }},createReaction:async()=>{},deleteReaction:async()=>{}};
  const agent={session:{id:'im-fixture'},ctx:{tools:registry}};
  const ctx={
    get:name=>services[name],
    llm:{resolveModelInfo:async()=>({})},
    tools:{guard:()=>{},getAll:owner=>view.getAll(owner)},agents:{get:()=>undefined},agentTeams:{},
    skills:{snapshot:async()=>({skills,complete:true}),get:async n=>skills.find(s=>s.name===n)},
    on(key,fn,options){
      const group=handlers.get(key)??[];
      if(options?.prepend)group.unshift(fn);else group.push(fn);
      handlers.set(key,group);
    },
    effect(fn){
      const item=fn();
      const list=typeof item?.next==='function'?[...item]:[item];
      const cleanup=()=>list.reverse().forEach(fn=>fn?.());
      dispose.push(cleanup);return cleanup;
    },
    im:{
      sources:{provide:()=>()=>{}},outputs:{register:out=>{bound=out;return ()=>{};}},
      sessions:{of:()=>({owner:p.owner}),deliveredTo:()=>undefined,
        ensure:async input=>{assert.equal(input.composition.agentPreset,p.preset);return record={...input,sessionId:agent.session.id};},agent:async()=>agent}
    }
  };
  const emit=async(key,...a)=>{let last;for(const fn of handlers.get(key)??[])last=await fn(...a);return last};
  const event={
    bot,message:{key:'mkey',referrer:{messageId:'om_test'},chat:{ref:{id:'oc_test'},key:'chat'},sender:{id:'ou_test'},addressed:true},
    reply:async()=>({status:'fixture'}),deliver:async(id,r)=>{delivered=r;}
  };
  const text='核验 dws.dws_ads_daily 的日期、渠道、曝光、点击字段与CTR口径，按渠道汇总2026-11-01至2026-11-30的曝光和点击，并附一条只含这四个字段的明细样例';
  const packet={type:'message',bot,message:{id:'om_test',sender:event.message.sender,chat:{id:'oc_test',type:'direct'},
    raw:{sender:{tenant_key:'tenant',sender_type:'user',sender_id:{open_id:'ou_test'}},
      message:{chat_type:'p2p',chat_id:'oc_test',message_id:'om_test',create_time:Date.now(),message_type:'text',content:JSON.stringify({text})}}}};
  return {ctx,bot,agent,event,packet,definitions,emit,attached,workspacePaths,title:()=>title,output:()=>bound,delivered:()=>delivered,record:()=>record,close:()=>dispose.reverse().forEach(f=>f())};
}
const baseline=process.env.SNAPSHOT_DIR;
for(const p of profiles())for(const legacy of (baseline?[true,false]:[false]))test((legacy?'snapshot | ':'candidate | ')+p.id+' | Desktop event → preloading → relay → skill → expiry',async t=>{
  const state=mkdtempSync(join(realpathSync(tmpdir()),'agent-events-'));
  const dir=join(root,'dist',p.id);
  const load=name=>import(legacy?join(baseline,'mcp-tools',p.plugin,'tool-runtime',name.split('/').at(-1)):join(dir,'plugin',name));
  const {mountChat}=await load('adapters/dsh/chat.js');
  const {deliveryId}=await load('packages/authorization/turn-grants.js');
  const settings=(await import(join(dir,'plugin/analyst.js'))).default;
  const workspace=join(state,'empty-workspace/.dsh/skills');
  cpSync(legacy?join(baseline,p.id,'skills'):join(dir,'skills'),workspace,{recursive:true});
  const skills=Object.keys(settings.references).map(name=>{
    const path=join(workspace,name,'SKILL.md');
    return {name,path,description:name,provider:'filesystem',source:'project-dsh',invocation:{modelInvocable:true},
      resourceBase:{kind:'directory',path:join(workspace,name)},content:readFileSync(path,'utf8')};
  });
  const h=harness(p,state,skills);
  t.after(()=>{h.close();rmSync(state,{recursive:true,force:true})});
  const marks=[];
  mountChat(h.ctx,{state,tenant:'tenant',bot:h.bot.id},(k,v)=>marks.push([k,v]),()=>()=>{});
  assert.equal(h.output().id,p.output);
  await h.emit('satori/receive',h.packet);
  const accepted=await h.emit('im/message',h.event,()=>assert.fail('unexpected pass-through'));
  assert.ok(accepted.sessions,JSON.stringify(marks.at(-1)));
  if(!legacy){
    assert.deepEqual([...h.workspacePaths],[h.record().composition.cwd]);
    assert.deepEqual([...h.attached],accepted.sessions);
    assert.match(h.title()?.title??'',/^测试同事 · 核验/u);
  }
  assert.equal(h.delivered().content.some(c=>c.text?.includes('本轮市场分析 Skill')),p.preload);
  assert.equal((await h.emit('im/message',h.event,()=>{})).kind,'ignored');
  const exec={agent:h.agent,toolStep:{},signal:new AbortController().signal};
  const skill=h.definitions.get('skill');
  const send=event=>h.emit('session/event',h.agent.session,event);
  await send({type:'turn/start',data:{turn:1}});
  await send({type:'user/message',data:{source:{kind:'im',form:'relay'},id:deliveryId(h.agent.session.id,h.event.message.key)}});
  const allowedTools=legacy ? expectedTools : [...expectedTools,'analyze_grouped'].sort();
  assert.deepEqual([...h.definitions.keys()].sort(),allowedTools);
  if (!legacy) {
    const calc=h.definitions.get('analyze_grouped');
    await assert.rejects(calc.execute({},{...exec,parent:{}}),/NO_VERIFIED/);
    assert.equal(JSON.parse(await calc.execute({operation:'summary'},exec)).code,'BUSINESS_SCOPE_MISMATCH');
  }
  assert.deepEqual(h.ctx.tools.getAll(h.agent).map(d=>d.name).sort(),allowedTools);
  assert.deepEqual(h.ctx.tools.getAll({...h.agent}),[]);
  if(!legacy)assert.ok(h.delivered().content.some(c=>c.text?.includes('无法完成渠道汇总')));
  const response=JSON.parse(await skill.execute({name:'source'},exec));
  assert.equal(response.file,'SKILL.md');
  assert.ok(response.content.length>50);
  const again=JSON.parse(await skill.execute({name:'source'},exec));
  assert.equal(again.already_loaded,true);
  const ref=JSON.parse(await skill.execute({name:'source',reference:'references/tools.md'},exec));
  assert.equal(ref.file,'references/tools.md');
  assert.ok(h.definitions.has('prepare_presentation')&&h.definitions.has('query_sql'));
  await assert.rejects(skill.execute({name:'source'},{...exec,parent:{}}),/NO_VERIFIED/);
  await send({type:'turn/end',data:{turn:1}});
  if(!legacy)assert.equal(h.record().chat,h.event.message.chat.key,'DSH output resolves the session default chat');
  await assert.rejects(skill.execute({},exec),/NO_LIVE/);
  if (!legacy) await assert.rejects(h.definitions.get('analyze_grouped').execute({},exec),/NO_LIVE/);
});

test('Feishu group titles use the admitted chat and keep a session title after the first rename', async()=>{
  const dir=join(root,'dist/query-agent-test/plugin');
  const {mountSessionDisplay}=await import(join(dir,'adapters/dsh/session-display.js'));
  const {feishuSessionTitle}=await import(join(dir,'adapters/feishu/session-title.js'));
  const signal=new AbortController().signal;
  const scopes=[];
  const event={bot:{adapterName:'lark',api:{getChat:async (id,params,signal)=>{
    scopes.push(id);
    assert.deepEqual(params,{});
    assert.equal(signal.aborted,false);
    return {name:'运营分析群'};
  }}},message:{chat:{ref:{}},sender:{name:'群成员'}}};
  const request={scope:'group',chat:'oc_fixture',sender:'ou_fixture',text:'请对比上周的两个渠道'};
  const titles=new Map();
  const api={get:session=>titles.get(session.id),rename:(session,title)=>titles.set(session.id,{title})};
  const display=mountSessionDisplay({get:name=>name==='sessionTitle'?api:undefined},'/fixture',()=>{});
  const first={id:'im-first'};
  await display.name(first,event,request,'上周渠道对比',signal);
  await display.name(first,event,request,'更新后的问题',signal);
  assert.equal(titles.get(first.id).title,'运营分析群 · 上周渠道对比');
  assert.deepEqual(scopes,['oc_fixture']);

  const second={id:'im-second'};
  event.bot.api.getChat=async()=>{throw new Error('scope denied');};
  await display.name(second,event,request,undefined,signal);
  assert.equal(titles.get(second.id).title,'飞书群聊 · 请对比上周的两个渠道');
  const confidential=await feishuSessionTitle(event,{...request,text:'```sql\nSELECT name FROM fixture\n```\n令牌：qgw_fixture https://example.invalid/x'},undefined,signal);
  assert.deepEqual(confidential,{title:'飞书群聊 · 新会话',resolved:false});
  event.message.chat.ref.name='电商数据分析协作群'.repeat(8);
  const limited=await feishuSessionTitle(event,{...request,text:'本期经营概览与主要渠道分布'.repeat(15)},undefined,signal);
  assert.ok(Buffer.byteLength(limited.title)<=80);
  assert.ok(limited.title.includes(' · '));
});

test('DSH scheduled preview and confirmation never grant a turn, manual execution uses a fresh IM relay',async t=>{
  const state=mkdtempSync(join(realpathSync(tmpdir()),'scheduled-host-'));
  const dir=join(root,'dist/warehouse-analyst/plugin');
  const p=(await import(join(dir,'analyst.js'))).default;
  const {mountChat}=await import(join(dir,'adapters/dsh/chat.js'));
  const h=harness(p,state,[]);
  t.after(()=>{h.close();rmSync(state,{recursive:true,force:true});});
  const replies=[];
  h.event.reply=async body=>{replies.push(body);};
  const chat={key:h.bot.id+'|oc_test',bot:h.bot.id,ref:{id:'oc_test',type:'direct'}};
  h.event.message.chat=chat;
  h.ctx.im.chat=()=>chat;
  h.ctx.im.send=async()=>({status:'confirmed'});
  mountChat(h.ctx,{state,tenant:'tenant',bot:h.bot.id},()=>{},()=>()=>{});
  async function incoming(id,text){
    const wire=h.packet.message.raw.message;
    wire.message_id=h.packet.message.id=h.event.message.referrer.messageId=id;
    h.event.message.key=h.bot.id+'|'+id;
    wire.content=JSON.stringify({text});
    await h.emit('satori/receive',h.packet);
    return h.emit('im/message',h.event,()=>assert.fail('unexpected pass-through'));
  }
  await incoming('om_first','每天9点帮我统计昨日订单');
  const id=replies[0].match(/确认 ([a-f0-9]{12})/)[1];
  await incoming('om_second','确认 '+id);
  assert.match(replies[1],/运行中/);
  assert.equal(h.delivered(),undefined);
  await incoming('om_third','执行 '+id);
  assert.equal(h.delivered().content[0].text,'统计昨日订单');
  assert.equal(h.delivered().trigger.referrer.messageId,'om_third');
  assert.ok(h.record().key.endsWith(':schedule:'+id+':1'));
  assert.match(h.title().title,/^⏰ 测试同事 · /);
});
