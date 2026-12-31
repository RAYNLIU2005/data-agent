import {test} from 'node:test';
import assert from 'node:assert/strict';
import {join} from 'node:path';
import {readFileSync} from 'node:fs';
import {files, root} from '../scripts/files.mjs';
import {adsPeriod,adsTable,adsCountFields} from '../packages/connectors/gateway/sample-scope.js';

test('Retired ads aggregation cannot reappear in source, Skills or published files',()=>{
  for(const dir of ['packages','adapters','profiles','skills','domains','dist']){
    for(const file of files(join(root,dir))){
      assert.doesNotMatch(file,/(^|\/)ads-summary\.js$/);
      assert.doesNotMatch(readFileSync(join(root,dir,file),'utf8'),/ads-summary\.js|summarize_ads_daily/,dir+'/'+file);
    }
  }
});
test('Scoped sample keeps the original four columns, valid dates and 93-day inclusive limit',()=>{
  const scope={...adsTable,fields:adsCountFields,start_date:'2026-01-01',end_date:'2026-04-03'};
  assert.equal(adsPeriod(scope).end_date,scope.end_date);
  for(const change of [{table:'other'},{fields:['cost_raw']},{end_date:'2026-02-30'},
    {end_date:'2026-04-04'},{end_date:'2025-12-31'}])assert.throws(()=>adsPeriod({...scope,...change}));
});
