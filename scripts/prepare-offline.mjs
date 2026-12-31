// Export only public package-manager cache material from a dedicated full online install.
import fs from 'node:fs';
import {join,resolve} from 'node:path';
import { suiteRegistry, profileKey } from '../deployment/desktop/registry.mjs';
import { desktopHost, imBundle, compatibleDesktop } from '../deployment/desktop/host.mjs';
import {atomicJson,copy,exists,readJson} from '../deployment/desktop/journal.mjs';
import {hash} from './files.mjs';
const [input,output]=process.argv.slice(2);
if(!input||!output)throw Error('Usage: node scripts/prepare-offline.mjs <dedicated-full-install-home> <new-seed-directory>');
const home=resolve(input),dest=resolve(output),host=desktopHost(process.env.DSH_TEST_APP);host.assertCompatible();
const registry=suiteRegistry(),admin=join(home,'.data-agent/suite'), inv=readJson(join(admin,'inventory.json'));
if(exists(dest))throw Error('Seed directory must be new');
const {id}=readJson(join(admin,'head.json'));
const metadata=join(admin,'transactions',id,'work/Library/Caches/pnpm/v12/metadata/https%3A+registry.npmjs.org');
const store=join(admin,'pnpm-store/v11');
const rootModules=join(home,profileKey,'node_modules');
const compatibleLicenses=new Set(['MIT','ISC','BSD-2-Clause','BSD-3-Clause','Apache-2.0','0BSD']);
const packages=new Map();
function listModules(dir){
  if(!exists(dir))return;
  for(const n of fs.readdirSync(dir).filter(n=>!n.startsWith('.'))){
    const paths=n.startsWith('@')?fs.readdirSync(join(dir,n)).map(x=>join(dir,n,x)):[join(dir,n)];
    for(const p of paths){
      const f=join(p,'package.json');if(!exists(f))continue;
      const pkg=readJson(f),key=pkg.name+'@'+pkg.version;
      if(packages.has(key))continue;
      const own=registry.bundles.find(b=>b.name===pkg.name&&b.version===pkg.version);
      if(!own&&!compatibleLicenses.has(pkg.license))throw Error('Redistribution metadata needs review: '+key+' / '+pkg.license);
      packages.set(key,{name:pkg.name,version:pkg.version,license:own?'internal Data Agent':pkg.license});
      listModules(join(p,'node_modules'));
    }
  }
}
for(const b of registry.bundles)if(inv.packages[b.id]?.archiveDigest!==b.archiveDigest)throw Error('Seed requires a full clean install of this release');
const direct=readJson(join(home,profileKey,'package.json')).dependencies??{};
if(Object.keys(direct).length!==registry.bundles.length+1||direct[imBundle]!==compatibleDesktop)throw Error('Use an isolated Profile with only suite dependencies');
listModules(rootModules);
for(const [src,out] of [[join(store,'files'),'store/v11/files'],[join(store,'index.db'),'store/v11/index.db'],[metadata,'metadata/https%3A+registry.npmjs.org']]){
  if(!exists(src))throw Error('Missing cache material: '+out);
  copy(src,join(dest,'content',out));
}
const files={};
function scan(dir,rel=''){
  for(const n of fs.readdirSync(dir).sort()){
    const path=join(dir,n), s=fs.lstatSync(path);
    if(s.isDirectory())scan(path,rel+n+'/');
    else if(s.isFile())files[rel+n]=hash(fs.readFileSync(path));else throw Error('Unexpected cache entry');
  }
}
scan(join(dest,'content'));
atomicJson(join(dest,'seed.json'),{schemaVersion:1,releaseId:registry.release.releaseId,desktop:host.report.desktopVersion,pnpm:host.report.runtime.pnpm,platform:'darwin-arm64',files});
atomicJson(join(dest,'packages-and-licenses.json'),[...packages.values()].sort((a,b)=>a.name.localeCompare(b.name)||a.version.localeCompare(b.version)));
console.log(packages.size,'dependency versions inventoried;',Object.keys(files).length,'cache files');
