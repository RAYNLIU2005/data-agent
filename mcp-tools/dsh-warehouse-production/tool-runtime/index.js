import {apply as odsGuide} from './ods-guide.js';
import {readFileSync,lstatSync,mkdirSync,writeFileSync} from 'node:fs';
import {homedir} from 'node:os';
import {join} from 'node:path';
import {prodApp} from './profile.js';
import {mountChat} from './chat.js';
import {mountDrainingChat} from './chat-lifecycle.js';
import {createWarehouseLookup} from './gateway-client.js';
import {createProductionMetadataLookup} from './production-metadata.js';

export const name='warehouse-production-ingress',inject=['im','imConnector','agents','tools','agentTeams','llm','skills'];
const base=join(homedir(),'openclaw-warehouse-production/runtime');
function read(relative){const path=join(base,relative),st=lstatSync(path);if(!st.isFile()||st.uid!==process.getuid()||(st.mode&0o077))throw Error('unsafe runtime configuration');return readFileSync(path,'utf8').trim()}
const sharedCatalogToken=join(homedir(),'lark-agents-lab-2b354c4/private/desktop-openmetadata-token');
function readSharedCatalogToken(){
 const stat=lstatSync(sharedCatalogToken);
 if(!stat.isFile()||stat.uid!==process.getuid()||(stat.mode&0o077))throw Error('unsafe catalog credential');
 return readFileSync(sharedCatalogToken,'utf8').trim();
}
export function apply(ctx){const c=JSON.parse(read('openclaw.json')),a=c.channels.feishu.accounts[prodApp],g=c.plugins.entries['gl-data-gateway'].config;
 if(a?.appId!==prodApp||a.enabled!==true||a.appSecret?.provider!=='feishu'||a.appSecret?.source!=='file'||g.expectedAppId!==prodApp||g.baseUrl!=='https://ai-chat-gateway.gl-inet.net'||g.legacyDataSourceId!=='data'||g.tokenFile!=='/run/warehouse-secrets/execution'||typeof g.expectedTenantKey!=='string'||!g.expectedTenantKey||a.groupSessionScope!=='group_sender'||a.requireMention!==true||a.dmPolicy!=='open'||a.groupPolicy!=='open')throw Error('production binding mismatch');
 const tenant=g.expectedTenantKey,bot='lark:'+prodApp,state=join(homedir(),'.local/state/dsh-warehouse-production');mkdirSync(state,{recursive:true,mode:0o700});const mark=(n,v)=>writeFileSync(join(state,n+'.json'),JSON.stringify({time:new Date().toISOString(),...v}),{mode:0o600});
 const lookup=createWarehouseLookup({app:prodApp,tenant,getToken:()=>read('secrets/execution'),mark});
 const metadataLookup=createProductionMetadataLookup({lookup,getToken:readSharedCatalogToken});
 odsGuide(ctx);
 void mountDrainingChat(ctx,(chatCtx,admitWork)=>mountChat(chatCtx,{bot,state,tenant,lookup,metadataLookup,mappingEnvironment:typeof g.mapping_environment==='string'&&/^[A-Za-z][A-Za-z0-9_.:-]{0,119}$/.test(g.mapping_environment)?g.mapping_environment:undefined},mark,admitWork),mark);
 let busy=false,disposed=false;async function ensure(){if(disposed||busy)return;busy=true;try{const svc=ctx.imConnector;if(!svc.platforms().includes('lark'))return;let b=svc.list().find(x=>x.appId===prodApp);if(!b)b=await svc.create({platform:'lark',label:'数仓数据分析师 · 正式',appId:prodApp,secret:read('secrets/feishu'),options:{platform:'feishu'},access:{chats:[],users:[],writable:true}});if(b.access.dispatch||!b.enabled)throw Error('unexpected persisted route');const s=svc.state(b.id);mark('host',{app:prodApp,kind:s.kind,status:s.status??null,version:'0.4.1',analysis_revision:'enterprise-query-mapping-v3.8-csv-chart-kpi',planner_available:ctx.get('subagents')?.getProvider('spawn')?.inheritsParentContext===false})}catch{mark('host',{kind:'setup-error'})}finally{busy=false}}const timer=setInterval(ensure,4000);ctx.effect(()=>()=>{disposed=true;clearInterval(timer)});void ensure();}
