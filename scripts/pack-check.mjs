import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { verifyRelease } from './release.mjs';
import { root, put, hash, encode, digestTree } from './files.mjs';
const write=process.argv.includes('--write');
const out=join(root,'dist','plugins');
if(write)mkdirSync(out,{recursive:true});
const archives={};
const {bundles,release}=verifyRelease();
for (const {id,name,path,files,pkg:manifest} of bundles) {
  assert.equal(manifest.dsh.bundle.patch,'./cordis.patch.yml');
  assert.ok(files['cordis.patch.yml']);
  const check=spawnSync('npm',['pack',...(write?['--pack-destination',out]:['--dry-run']),'--offline','--json','--ignore-scripts'],
    {cwd:path,encoding:'utf8',timeout:30000});
  assert.equal(check.status,0,check.stderr);
  const [pkg]=JSON.parse(check.stdout);
  assert.equal(pkg.name,name);
  assert.deepEqual(pkg.files.map(file=>file.path).sort(),Object.keys(files).sort(),id);
  if(write)archives[id]={name,version:pkg.version,file:pkg.filename,sha256:hash(readFileSync(join(out,pkg.filename)))};
  console.log(id,pkg.files.length,'plugin files packaged');
}
if(write){
  put(join(out,'index.json'),encode({releaseId:release.releaseId,archives}));
  const dir=join(root,'dist');const hashes=digestTree(dir);delete hashes.SHA256SUMS;
  put(join(dir,'SHA256SUMS'),Object.entries(hashes).map(([name,sha])=>sha+'  '+name+'\n').join(''));
}
