// Runs under the installed Desktop executable with ELECTRON_RUN_AS_NODE=1.
// Compose real Bundle layers and import real packages, without applying the
// business ingress plugins or contacting Feishu/Gateway.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {suiteRegistry,profileKey} from '../deployment/desktop/registry.mjs';
import {atomicJson,readJson} from '../deployment/desktop/journal.mjs';
import {imBundle} from '../deployment/desktop/host.mjs';

const [app,home]=process.argv.slice(2);
if(!process.versions.electron||!app||!home)throw Error('Run using the Desktop carrier and an isolated install home');
const {bundles}=suiteRegistry(), current=join(home,profileKey);
const asar=join(app,'Contents/Resources/app.asar/dsh/node_modules/@deepseek-ai');
const boot=await import(join(asar,'dsh-app-boot/lib/index.js'));
const {Context}=await import(join(asar,'cordis/lib/index.js'));
const anchor=join(asar,'dsh/package.json');
const tmp=fs.mkdtempSync(join(fs.realpathSync(tmpdir()),'agent-host-check-'));
try{
  const m=readJson(join(current,'package.json'));
  m.dsh.profile.bundles=[...new Set([...m.dsh.profile.bundles,imBundle,...bundles.map(b=>b.name)])];
  atomicJson(join(tmp,'package.json'),m);
  fs.symlinkSync(join(current,'node_modules'),join(tmp,'node_modules'),'dir');
  const profile=boot.loadProfileDirectory('dsh',tmp,anchor);
  assert.deepEqual(profile.skippedBundles,[]);
  const rows=boot.composeEntries(profile.layers.map(x=>x.patches));
  const resolved=await boot.createRuntimeResolution({installAnchor:anchor,profile,home:join(home,'.dsh')});
  for(const name of ['@deepseek-ai/dsh-agent-preset','@deepseek-ai/dsh-skill-filesystem','@deepseek-ai/dsh-persona',imBundle])boot.resolveBundleDir('dsh',name,anchor,tmp);
  for(const b of bundles){
    const id=b.p?b.name:'shared-feishu-report';
    assert.equal(rows.filter(r=>r.id===id&&r.name===b.name).length,1,b.name);
    if (b.p) {
      const {openStore}=await import(join(current,'node_modules',b.name,'packages/scheduling/store.js'));
      const store=openStore(join(tmp,b.name));
      try {
        const preview=store.handle({scope:'fixture',destination:'fixture',message:'preview',text:'每天9点检查订单'});
        assert.match(preview.text,/确认/);
      } finally {store.close();}
    }
    const actual=await import(join(current,'node_modules',b.name,'index.js'));
    assert.equal(typeof actual.apply,'function',b.name);
    assert.ok(actual.inject.includes('im')&&actual.inject.includes('imConnector'));
  }
  const card=await import(join(current,'node_modules','dsh-shared-feishu-card/index.js'));
  const ctx=new Context();let registered=0, disposed=0;
  ctx.provide('im',{outputs:{register(output){assert.equal(output.id,'shared-feishu-report');registered++;return ()=>{disposed++;};}}});
  ctx.provide('imConnector',{list:()=>[]});
  try{
    let output;
    const actual={outputs:{register(x){output=x;registered++;return ()=>{disposed++;};}}};
    // Use Cordis effects with sterile host I/O, not a GUI login or a live bot.
    ctx.set('im',actual);
    await ctx.plugin(card);
    assert.equal(registered,1);
    let sent=0;
    await output.begin({}, {chat:'fixture-room',send:async()=>{sent++;}}).end({trigger:{chat:{bot:'lark:fixture',key:'different-room'}}});
    assert.equal(sent,0);
  }finally{await ctx.fiber.dispose();}
  assert.equal(disposed,1);
  console.log(JSON.stringify({carrierNode:process.versions.node,electron:process.versions.electron,dsh:boot.getDshRuntimeVersion(),layers:profile.layers.length,pluginsImported:bundles.length,resolver:resolved.constructor.name,sharedCordisEffectDisposed:true,liveBusinessMount:false},null,2));
}finally{fs.rmSync(tmp,{recursive:true,force:true});}
