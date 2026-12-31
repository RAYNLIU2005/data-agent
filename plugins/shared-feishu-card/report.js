import {h} from '@deepseek-ai/satori-element';import {reportBlocks,finalText,pagesFor} from './feishu-output.js';import {chartSpec,plot,stagedImage} from './report-chart.js';
const p=s=>h('p',s), panel=(s,nodes)=>h('details',h('summary',s),...nodes);
const clip=(s,n)=>[...s].slice(0,n).join('');
const noImage='图表未能生成或上传。';
function card(agentName,a,nodes){
 const problem=a.stopKind==='blocked'||a.status!=='done';
 const title=problem?'📊 '+agentName+' · 处理状态':'📊 '+agentName;
 const note=['Agent: '+agentName];const route=a.session?.composition;
 for(const [label,k] of [['Model','model'],['Provider','provider']]){
   const value=route?.[k];if(typeof value==='string'&&/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(value))note.push(label+': '+value);
 }
 return h('message',h('meta',{name:'prefer-expressive-mode',value:'true'}),h('title',{theme:problem?'warning':'info'},title),...nodes,h('hr'),p(h('span',{color:'muted'},note.join(' | '))));
}
function visibleText(el){return el.type==='text'?el.attrs.content:el.type==='br'?'\n':el.children.map(visibleText).join('')}
export async function buildReport(a,io,bot,render=plot,agentName='飞书智能体',chartPolicy){const source=finalText(a),target={chat:a.trigger?.chat?.ref??{id:String(io.chat).split('|')[1],type:'direct'}};let chunks=reportBlocks(source);const nodes=[],summary=[];let pending=[],seen=0,chars=0,charts=0,images=0;
 const flush=()=>{if(pending.length)nodes.push(panel('展开分析明细',pending));pending=[]};
 for(const b of chunks){if(b.kind==='chart'){
   flush();
   let spec;
   const entry={index:++charts,status:'rejected'};
   chartPolicy?.diagnostics.push(entry);
   try {
     if(charts>3)throw Error('CHART_LIMIT');
     spec=chartSpec(b.value,chartPolicy?96:36);
     entry.type=spec.type;
     if(chartPolicy){
       const proof=chartPolicy.verify(b.value,spec);
       if(proof.code)throw Error(proof.code);
       entry.request_id=proof.request_id;
     }
     if(!bot||a.trigger?.chat?.bot!==bot.id||a.trigger.chat.key!==io.chat)throw Error('CHART_UNBOUND');
     entry.status='validated';
     const png=await render(spec);
     entry.status='rendered';
     const deliveryScope=chartPolicy?a.trigger?.referrer?.messageId??'':'';
     if(chartPolicy&&!deliveryScope)throw Error('CHART_UNBOUND');
     const src=await stagedImage(bot,target,png,deliveryScope);
     entry.status='uploaded';
     nodes.push(h('img',{src,alt:spec.title}));images++;
   }catch(error){
     entry.code=/^CHART_[A-Z_]+$/.test(error.message)?error.message
       :entry.status==='rendered'?'CHART_UPLOAD_FAILED'
       :entry.status==='validated'?'CHART_RENDER_FAILED':'CHART_INVALID_SPEC';
     nodes.push(p(noImage+(spec&&!chartPolicy?' '+spec.title:'')));
   }
   if(spec&&(!chartPolicy||entry.status==='uploaded')){
     const data=spec.labels.map((label,i)=>label+'：'+spec.values[i]+(spec.unit?' '+spec.unit:'')).join('\n');
     nodes.push(panel('查看图表数据',[p(data)]));
   }
   continue;
 }
 if(b.kind==='code'){flush();nodes.push(panel('查看代码 · '+b.lang,b.nodes));continue}
 const raw=b.nodes.map(visibleText).join('\n');if(summary.length<4&&b.kind!=='table')summary.push(raw);
 if(b.kind==='table'){flush();nodes.push(...b.nodes);continue}
 if(raw.length>650||seen>=4||chars>550){pending.push(...b.nodes)}else{nodes.push(...b.nodes);seen++;chars+=raw.length}}
 flush();if(!nodes.length)nodes.push(p('本次没有可展示的报告正文。'));
 const omitted=p('报告超出单张飞书卡片的容量，以下仅展示摘要；完整明细未在本卡中展示。');
 const compact=()=>card(agentName,a,[omitted,...summary.slice(0,2).map(s=>p(clip(s,320))),...nodes.filter(n=>n.type==='img'),...source.split('\n').filter(s=>/请求\s*ID[：:\s`]*[0-9a-f]{32}/i.test(s)).slice(-2).map(s=>p(clip(s,100)))]);
 const full=card(agentName,a,nodes);if(!bot)return {page:Buffer.byteLength(full.toString())<=8000?full:compact(),images};
 // Validate the actual adapter/JSON wire body before publishing (dry-run never sends).
 try{const r=await bot.render(target,full);const w=r.payloads[0];if(r.mode!=='card'||r.payloads.length!==1||w.msg_type!=='interactive'||Buffer.byteLength(JSON.stringify({msg_type:'interactive',content:JSON.stringify(w.content)}))>28500)throw Error('size');return {page:full,images}}catch{if(chartPolicy)return {pages:chartFallback(a,chartPolicy),images:0};return {page:compact(),images,compact:true}}
}
function chartFallback(a,policy){
 return pagesFor(policy.withoutCharts(finalText(a))+'\n\n图表未能随本次消息展示。',a.status);
}
export async function publishReport(a,io,bot,render,agentName='飞书智能体',chartPolicy){
 let built;
 try{built=await buildReport(a,io,bot,render,agentName,chartPolicy)}
 catch{
   if(chartPolicy)built={pages:chartFallback(a,chartPolicy),images:0};
   else{
     const clean=finalText(a).split(/(?:^|\n)```dsh-chart\b/)[0];
     built={page:card(agentName,a,[p(clip(clean,600)||'报告未能排版。'),p('未能展示完整排版。')]),images:0,compact:true};
   }
 }
 const pages=built.pages??[built.page];
 let confirmed=0,last,ids=[];
 for(const page of pages){
   try{last=await io.send(page)}catch{last={status:'uncertain'};}
   if(last?.status!=='confirmed')break;
   confirmed++;
   const messageId=last.message?.referrer?.messageId??last.handle?.id??last.id;
   if(typeof messageId==='string'&&/^om_[\w-]+$/.test(messageId))ids.push(messageId);
 }
 const answer={status:confirmed===pages.length?'confirmed':confirmed?'partial':last?.status??'uncertain',
               pages:pages.length,confirmed,images:built.images,compact:!!built.compact};
 if(chartPolicy){
   answer.chart_delivery={blocks:chartPolicy.diagnostics,images_in_payload:built.images,
     images_confirmed:confirmed===pages.length?built.images:0,
     text_only_fallback:Boolean(built.pages),message_ids:ids};
 }
 return answer;
}
