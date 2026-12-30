import {apply as odsGuide} from './ods-guide.js';
import {readFileSync,lstatSync,mkdirSync,writeFileSync} from 'node:fs';
import {homedir} from 'node:os';
import {join} from 'node:path';
import {marketApp} from './profile.js';
import {mountChat} from './chat.js';
import {mountDrainingChat} from './chat-lifecycle.js';
import {createWarehouseLookup} from './gateway-client.js';
import {createProductionMetadataLookup} from './production-metadata.js';

export const name='manufacturing-analyst-ingress',inject=['im','imConnector','agents','tools','agentTeams','llm','skills'];
const base=join(homedir(),'openclaw-manufacturing-analyst/runtime');
function read(relative){const path=join(base,relative),st=lstatSync(path);if(!st.isFile()||st.uid!==process.getuid()||(st.mode&0o077))throw Error('unsafe runtime configuration');return readFileSync(path,'utf8').trim()}
const sharedCatalogToken=join(homedir(),'lark-agents-lab-2b354c4/private/desktop-openmetadata-token');
function readSharedCatalogToken(){
 const stat=lstatSync(sharedCatalogToken);
 if(!stat.isFile()||stat.uid!==process.getuid()||(stat.mode&0o077))throw Error('unsafe catalog credential');
 return readFileSync(sharedCatalogToken,'utf8').trim();
}
export function apply(ctx){
 const {appId, tenantKey: tenant} = JSON.parse(read('binding.json'));
 if (appId !== marketApp || typeof tenant !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(tenant)) throw Error('Manufacturing analyst binding mismatch');
 const bot = 'lark:' + marketApp;
 const state = join(homedir(), '.local/state/dsh-manufacturing-analyst');
 mkdirSync(state,{recursive:true,mode:0o700});const mark=(n,v)=>writeFileSync(join(state,n+'.json'),JSON.stringify({time:new Date().toISOString(),...v}),{mode:0o600});
 const lookup=createWarehouseLookup({app:marketApp,tenant,getToken:()=>read('secrets/execution'),mark});
 const metadataLookup=createProductionMetadataLookup({lookup,getToken:readSharedCatalogToken});
 odsGuide(ctx);
 void mountDrainingChat(ctx,(chatCtx,admitWork)=>mountChat(chatCtx,{bot,state,tenant,lookup,metadataLookup},mark,admitWork),mark);
 let busy=false,disposed=false;async function ensure(){if(disposed||busy)return;busy=true;try{const svc=ctx.imConnector;if(!svc.platforms().includes('lark'))return;let b=svc.list().find(x=>x.appId===marketApp);if(!b)b=await svc.create({platform:'lark',label:'制造中心数据分析师',appId:marketApp,secret:read('secrets/feishu'),options:{platform:'feishu'},access:{chats:[],users:[],writable:true}});if(b.access.dispatch||!b.enabled)throw Error('unexpected persisted route');const s=svc.state(b.id);mark('host',{app:marketApp,kind:s.kind,status:s.status??null,version:'0.1.0',analysis_revision:'enterprise-query-mapping-v3.8-composition-kpi',planner_available:ctx.get('subagents')?.getProvider('spawn')?.inheritsParentContext===false})}catch{mark('host',{kind:'setup-error'})}finally{busy=false}}const timer=setInterval(ensure,4000);ctx.effect(()=>()=>{disposed=true;clearInterval(timer)});void ensure();}
