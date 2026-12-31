// Operator-side handoff for an authorized report producer. Never exposed as an Agent tool.
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, readFileSync, writeFileSync, renameSync, unlinkSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { binding } from '../packages/scheduling/report.js';
import { latestSlot, local } from '../packages/scheduling/calendar.js';

const [action, path, id, expected] = process.argv.slice(2);
if (!['inspect','publish','revoke'].includes(action) || !path || !/^[a-f0-9]{12}$/.test(id))
  throw Error('Usage: node scripts/scheduled-report.mjs inspect|publish|revoke STATE TASK_ID [BINDING]');
const state=resolve(path);
const db=new DatabaseSync(join(state,'scheduling','tasks.sqlite'),{readOnly:true});
const task=JSON.parse(db.prepare('SELECT body FROM tasks WHERE id=?').get(id)?.body ?? 'null');
db.close();
if (!task?.spec.auto || task.status!=='运行中') throw Error('ACTIVE_AUTOMATIC_TASK_REQUIRED');
const now=Date.now();
const slot=task.next>now ? task.next : latestSlot(task.spec,now);
const key=binding(task,slot);
const folder=join(state,'approved-reports');
const file=join(folder,key+'.json');
if (action==='inspect') {
  const [tenant,bot,scope,chat,sender]=JSON.parse(task.scope);
  console.log(JSON.stringify({id,version:task.version,tenant,bot,scope,chat,sender,destination:task.destination,
    specification:task.spec,slot,beijing:local(slot),binding:key}));
} else {
  if (key!==expected || now<slot-900000 || now>=slot+900000) throw Error('STALE_OR_MISMATCHED_OCCURRENCE');
  const data=action==='revoke' ? {authorized:false} : JSON.parse(readFileSync(0,'utf8'));
  if (action==='publish' && (data.authorized!==true || data.complete!==true || data.binding!==key ||
      !Number.isSafeInteger(data.expires) || data.expires<=Math.max(now,slot) || data.expires>slot+3600000))
    throw Error('EXPLICIT_CURRENT_APPROVAL_REQUIRED');
  const bytes=JSON.stringify({binding:key,authorized:data.authorized,complete:data.complete,expires:data.expires,
    period:data.period,source:data.source,metrics:data.metrics});
  if (Buffer.byteLength(bytes)>16384) throw Error('OVERSIZED_REPORT');
  mkdirSync(folder,{recursive:true,mode:0o700});
  const temp=join(folder,randomUUID());
  writeFileSync(temp,bytes,{mode:0o600,flag:'wx'});
  try { renameSync(temp,file); } catch (error) { unlinkSync(temp); throw error; }
}
