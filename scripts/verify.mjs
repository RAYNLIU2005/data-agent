import { join, dirname, resolve } from 'node:path';
import { readFileSync, existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { verifyRelease } from './release.mjs';
import { root, json, files, hash } from './files.mjs';

const {items,release}=verifyRelease();
const map=json(join(root,'docs/file-map.json'));
for(const entry of map) assert.ok(existsSync(join(root,entry.source)),entry.old);
let checked=0;
const checkedText = new Set();
const python=[];
for(const {p,record,path} of items){
  for(const key of Object.keys(record.files)){
    if(!key.startsWith('plugin/')) continue;
    const file=join(path,key);
    if(file.endsWith('.json')) json(file);
    if(file.endsWith('.py')) python.push(file);
    if(!/\.m?js$/.test(file))continue;
    const source=readFileSync(file,'utf8');
    assert.ok(!source.includes('/Users/'),key);
    for(const match of source.matchAll(/(?:from\s*|import\(\s*|new URL\(\s*)['"](\.[^'"\n]+)['"]/g)){
      const dep=resolve(dirname(file),match[1]);
      assert.ok(dep.startsWith(join(path,'plugin')+'/')&&existsSync(dep),key+' -> '+match[1]);
      if(key.startsWith('plugin/packages/'))assert.ok(!dep.includes('/adapters/'),key);
    }
    if(!checkedText.has(hash(source))) {
      const result=spawnSync(process.execPath,['--check',file],{encoding:'utf8'});
      assert.equal(result.status,0,result.stderr);
      checkedText.add(hash(source));
    }
    checked++;
  }
  console.log(p.id, Object.keys(record.files).length,'files verified');
}
const parsed=spawnSync('python3',['-c','import ast,sys,pathlib; [ast.parse(pathlib.Path(p).read_text(),filename=p) for p in sys.argv[1:]]',...python],{encoding:'utf8'});
assert.equal(parsed.status,0,parsed.stderr||String(parsed.error));
console.log('JS modules',checked,'Python sources',python.length,'source mapping',map.length,'release',release.releaseId);
