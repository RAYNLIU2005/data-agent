import { createRequire } from 'node:module';
import { randomBytes, createHash } from 'node:crypto';
import { mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { local, nextSlot, latestSlot, parseSpec } from './calendar.js';
import { binding, report } from './report.js';

export const help = [
  '定时任务 · 北京时间 · 仅当前聊天',
  '示例：每天上午9点帮我分析昨日订单',
  '自主查数：每天 09:00 自动分析 昨日订单（需启用）',
  '或：/定时 每周一 09:00 自动报告 销售周报',
  '默认仅提醒，回复“执行 编号”后按新消息查数。自动报告需要已授权上游供数。',
  '我的定时任务｜详情、执行、历史、暂停、恢复、删除 + 编号',
  '修改 编号 每天 10:00 新问题（需再次确认）'
].join('\n');
const actions = /^(确认删除|确认|执行|历史|详情|暂停|恢复|删除|修改|取消)\s*#?([a-f0-9]{12})(?:\s+(.+))?$/u;
const start = /^(?:以后|请)?(?:每天|每日|每周[一二三四五六日天]|每月\d{1,2}[日号])\s*(?:上午|早上|下午|晚上)?\d{1,2}[:：点]/u;
export function isSchedule(text) {
  return actions.test(text) || start.test(text) || /^(?:[/]定时(?:\s|$)|(?:查看)?我的定时任务$|定时任务帮助$)/u.test(text);
}
const describe = t => [t.id,t.status,t.provider==='native'?'DSH 原生 · '+(t.sync ?? '待同步'):'本地',t.spec.cycle,t.spec.clock,t.spec.analyze?'自动分析（到点查数并发送）':t.spec.auto?'自动报告（需上游授权供数）':'提醒后本人执行',t.spec.question].join(' · ');
const reply = text => ({text});
const id = () => randomBytes(6).toString('hex');
export {taskScope as scopeKey} from './context.js';
const fingerprint=value=>createHash('sha256').update(value).digest('hex').slice(0,32);
export function openStore(state) {
  const dir = join(state,'scheduling');
  mkdirSync(dir,{recursive:true,mode:0o700});
  const {DatabaseSync}=createRequire(import.meta.url)('node:sqlite');
  const db = new DatabaseSync(join(dir,'tasks.sqlite'));
  db.exec(`
    PRAGMA busy_timeout=3000;
    CREATE TABLE IF NOT EXISTS tasks(id TEXT PRIMARY KEY,scope TEXT NOT NULL,body TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS owned ON tasks(scope);
    CREATE TABLE IF NOT EXISTS runs(task TEXT, slot INTEGER, revision INTEGER, status TEXT, PRIMARY KEY(task,slot));
    CREATE TABLE IF NOT EXISTS seen(message TEXT PRIMARY KEY, expires INTEGER);
  `);
  db.exec(`
    CREATE TABLE IF NOT EXISTS native_links(task TEXT PRIMARY KEY, link TEXT, pending INTEGER DEFAULT 0);
    CREATE TABLE IF NOT EXISTS delivery_log(task TEXT, slot INTEGER, operation TEXT, state TEXT,
      acknowledgement TEXT, PRIMARY KEY(task,slot));
  `);
  const active=new Map();
  const sql = query => db.prepare(query);
  function atomic(fn) {
    db.exec('BEGIN IMMEDIATE');
    try { const result = fn(); db.exec('COMMIT'); return result; }
    catch(e) { db.exec('ROLLBACK'); throw e; }
  }
  function save(t) {
    sql('INSERT INTO tasks VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET body=excluded.body').run(t.id,t.scope,JSON.stringify(t));
  }
  const get = (key,scope) => JSON.parse(sql('SELECT body FROM tasks WHERE id=? AND scope=?').get(key,scope)?.body ?? 'null');
  const list = scope => sql('SELECT body FROM tasks WHERE scope=?').all(scope).map(r=>JSON.parse(r.body));
  // Legacy group rows were keyed to the parent only. Never infer authorization
  // for any topic. Quarantine in place, preserving the operator's audit trail.
  atomic(()=>{
    for (const row of sql("SELECT body FROM tasks WHERE json_extract(body,'$.status')!='待重新确认'").all()) {
      const t=JSON.parse(row.body);
      if (!t.scope.startsWith('[')) continue;
      const parts=JSON.parse(t.scope);
      if (parts[2]==='group' && !parts[5]) {t.status='待重新确认'; save(t);}
    }
  });
  function handle({scope,destination,message,text,provider='local',analysisEnabled=false}, now=Date.now()) {
    const response=atomic(()=>{
      sql('DELETE FROM seen WHERE expires<=?').run(now);
      sql("DELETE FROM tasks WHERE json_extract(body,'$.status')='草稿' AND json_extract(body,'$.expires')<=?").run(now);
      if (!sql('INSERT OR IGNORE INTO seen VALUES(?,?)').run(JSON.stringify([scope,message]),now+300000).changes) return {};
      if (/^(?:查看)?我的定时任务$/.test(text)) {
        return reply(list(scope).filter(t=>!t.removed && t.destination===destination).map(t=>describe(t).slice(0,90)).join('\n') || '当前聊天没有你的定时任务。');
      }
      const [,op,key,rest] = actions.exec(text) ?? [];
      let t = key && get(key,scope);
      if (key && (!t || t.removed || t.destination!==destination)) return reply('当前聊天没有你的这个任务。');
      if (!op || op==='修改') {
        const spec = parseSpec(op ? rest ?? '' : text.replace(/^(?:[/]定时\s*|以后|请)/u,''));
        if (!spec || t?.status==='草稿' || !spec.auto && /(?:告警|预警|超过.*通知)/.test(spec.question)) return reply(help);
        if (spec.analyze && (!analysisEnabled || (t ? t.provider : provider)!=='native'))
          return reply('自动分析未启用或当前任务不是原生任务，请检查配置后新建。');
        if (list(scope).filter(v=>!v.removed).length>=20) return reply('本聊天已达个人任务上限，请删除不用的任务。');
        const draft = {id:id(),scope,provider:t ? t.provider ?? 'local' : provider,destination:t?.destination ?? destination,spec,status:'草稿',version:1,
          replace:t?.id,base:t?.version,expires:now+600000};
        save(draft);
        return reply(describe(draft)+'\n仅发送到'+(t?'原聊天位置':'本聊天位置')+'，下次 '+local(nextSlot(spec,now))+' 北京时间。'+
          (spec.analyze?'确认后每期按当前私聊个人或群聊权限自动查数并发送至此处。':spec.auto?'只发送外部已授权指标，未配置数据源不会出报。':'到点仅提醒，不会自动查询。')+
          '\n10 分钟内回复 确认 '+draft.id+' 或 取消 '+draft.id+(spec.auto || spec.analyze?'':'，试查请回复 执行 '+draft.id));
      }
      if (rest) return reply(help);
      if (op==='详情') return reply(describe(t)+'\n版本 '+t.version+(t.status==='运行中'?' · 下次 '+local(t.next)+' 北京时间':''));
      if (op==='历史') return reply(sql('SELECT * FROM runs WHERE task=? ORDER BY slot DESC LIMIT 10').all(key)
        .map(r=>local(r.slot)+' v'+r.revision+' '+r.status).join('\n') || '暂无定时执行记录。');
      if (op==='执行') {
        if (t.spec.analyze && t.status==='草稿') return reply('请先确认自动分析任务。');
        if (t.spec.auto) return reply('自动报告由上游按计划时点供数。请用普通问数消息重新查询。');
        return {question:t.spec.question,task:t.id,version:t.version};
      }
      if (op==='取消' && t.status==='草稿') {
        sql('DELETE FROM tasks WHERE id=?').run(key);
        return reply('已取消草稿。');
      }
      if (op==='确认' && t.status==='草稿') {
        if (t.spec.analyze && (!analysisEnabled || t.provider!=='native' || !/^om_[\w-]{1,125}$/.test(message)))
          return reply('无法验证自动分析任务，未生效。');
        const old = t.replace && get(t.replace,scope);
        if (t.replace && (old?.version!==t.base || old.removed || old.destination!==destination)) return reply('原任务已变化，请重新修改。');
        const same = list(scope).find(x=>!x.removed && x.status!=='草稿' && x.id!==t.replace && JSON.stringify(x.spec)===JSON.stringify(t.spec));
        if (same) return reply('已有相同任务 '+same.id);
        sql('DELETE FROM tasks WHERE id=?').run(key);
        t = {id:old?.id ?? key,...(t.spec.analyze?{confirmation:message,confirmedDraft:key}:{}),scope,provider:t.provider,destination:t.destination,spec:t.spec,version:(old?.version ?? 0)+1,
          status:old?.status ?? '运行中',next:nextSlot(t.spec,now)};
      } else if (t.status==='草稿') return reply('请确认或取消草稿。');
      else if (op==='删除') {
        t.deleteBefore = now+300000;
        save(t);
        return reply('5 分钟内回复 确认删除 '+key+'，将清除任务与历史。');
      } else if (op==='确认删除' && t.deleteBefore>now) {
        sql('DELETE FROM tasks WHERE id=? OR json_extract(body,\'$.replace\')=?').run(key,key);
        if (t.provider==='native') {
          t.removed=true; t.status='已删除'; t.version++; save(t);
        }
        sql('DELETE FROM runs WHERE task=?').run(key);
        sql('DELETE FROM delivery_log WHERE task=?').run(key);
        return reply('已删除 '+key);
      } else if (op==='暂停' || op==='恢复') {
        if (op==='恢复' && t.spec.analyze && !analysisEnabled) return reply('自动分析未启用，无法恢复。');
        const status = op==='暂停'?'已暂停':'运行中';
        if (status!==t.status) {
          t.status=status; t.version++; delete t.deleteBefore;
          t.next=nextSlot(t.spec,now);
        }
      } else return reply(help);
      if (t.provider==='native') t.sync='待同步';
      save(t);
      return reply(describe(t)+(t.status==='运行中'?'\n下次 '+local(t.next)+' 北京时间':''));
    });
    for (const [key,item] of active) {
      const current=get(key,item.task.scope);
      if (!current || current.version!==item.task.version || current.status!=='运行中') item.abort.abort();
    }
    return response;
  }

  // One writer owns a native mutation. A crash leaves an explicit pending row
  // for operator reconciliation rather than blindly creating a duplicate.
  async function syncNative(adapter,allowed,signal) {
    const rows=sql("SELECT body FROM tasks WHERE json_extract(body,'$.provider')='native'").all();
    for (const row of rows) {
      const t=JSON.parse(row.body);
      if (t.status==='草稿' || !allowed(t) || signal.aborted) continue;
      const claimed=atomic(()=>{
        const latest=get(t.id,t.scope);
        if (!latest || latest.version!==t.version || latest.status!==t.status) return;
        sql('INSERT OR IGNORE INTO native_links(task) VALUES(?)').run(t.id);
        return sql('UPDATE native_links SET pending=1 WHERE task=? AND pending=0 RETURNING link').get(t.id);
      });
      if (!claimed) continue;
      const old=JSON.parse(claimed.link ?? 'null');
      let response;
      try {
        // A stalled host must not block local tasks or plugin shutdown.
        let cancel;
        const timeout=new Promise(resolve=>{
          cancel=()=>resolve(null);
          signal.addEventListener('abort',cancel,{once:true});
        });
        try { response=await Promise.race([adapter(t,old,signal),timeout]); }
        finally { signal.removeEventListener('abort',cancel); }
      } catch { response=null; }
      atomic(()=>{
        const current=get(t.id,t.scope);
        if (!current) return;
        if (!response) {
          current.sync='同步失败，需检查';
          // Creation may have committed remotely. Do not retry it automatically.
          if (old) sql('UPDATE native_links SET pending=0 WHERE task=?').run(t.id);
          save(current);
          return;
        }
        if (t.removed) {
          sql('DELETE FROM native_links WHERE task=?').run(t.id);
          sql('DELETE FROM tasks WHERE id=?').run(t.id);
          return;
        }
        sql('UPDATE native_links SET link=?,pending=0 WHERE task=?').run(JSON.stringify(response.link ?? null),t.id);
        if (current.version!==t.version || current.removed) return;
        current.sync='已同步';
        const receipt=response.receipt;
        if (receipt && Date.parse(receipt.scheduledAt)>=current.next) {
          current.inbox={slot:Date.parse(receipt.scheduledAt),revision:t.version,
            receipt:fingerprint(JSON.stringify([receipt.targetSessionId,receipt.messageId]))};
        }
        save(current);
      });
    }
  }

  function claim(now, allowed) {
    return atomic(()=>{
      sql("UPDATE delivery_log SET state='UNCERTAIN' WHERE state='DISPATCHING' AND slot<?").run(now-7200000);
      sql('DELETE FROM delivery_log WHERE slot<?').run(now-90*86400000);
      sql("UPDATE runs SET status='UNCERTAIN' WHERE status='DISPATCHING' AND slot<?").run(now-7200000);
      const due = sql("SELECT body FROM tasks WHERE json_extract(body,'$.status')='运行中' AND json_extract(body,'$.next')<=? ORDER BY json_extract(body,'$.next')").all(now);
      for (const row of due) {
        const t=JSON.parse(row.body);
        if (active.has(t.id) || !allowed(t)) continue;
        const slot=latestSlot(t.spec,now);
        if (t.provider==='native' && (t.sync!=='已同步' || t.inbox?.revision!==t.version || t.inbox.slot!==slot)) continue;
        const late=now-slot;
        let payload;
        if (late>=3600000) payload={status:'MISSED'};
        else if (t.spec.analyze) payload={text:t.spec.question};
        else if (t.spec.auto) payload=report(state,{...t,rule:t.spec.rule},slot,now);
        else payload={text:'定时提醒 #'+t.id+' · '+local(slot)+' 北京时间\n创建人请回复 执行 '+t.id+' 按回复当天查询，或 详情 '+t.id+' 查看任务。'};
        if (payload.status==='WAITING' && late<900000) continue;
        if (payload.status==='DENIED') t.status='已暂停';
        t.next=nextSlot(t.spec,now);
        save(t);
        const result=sql('INSERT OR IGNORE INTO runs VALUES(?,?,?,?)').run(t.id,slot,t.version,payload.status==='WAITING'?'NO_DATA':payload.status ?? 'DISPATCHING');
        sql('DELETE FROM runs WHERE task=? AND slot<?').run(t.id,now-90*86400000);
        if (result.changes && payload.text) {
          const operation='data-agent:'+t.id+':'+slot;
          sql('INSERT INTO delivery_log VALUES(?,?,?,?,NULL)').run(t.id,slot,operation,'DISPATCHING');
          return {t,slot,text:payload.text,operation};
        }
      }
    });
  }
  async function tick(send,allowed,clock=Date.now,limit=20) {
    for(let i=0;i<limit;i++){
      const job=claim(clock(),allowed);
      if (!job) return;
      const {t,slot,text}=job;
      let status='UNCERTAIN';
      let ack=null;
      try {
        const {operation}=job;
        const abort=new AbortController();
        active.set(t.id,{task:t,abort});
        const valid=()=>{
          const current=get(t.id,t.scope);
          return current?.version===t.version && current.status==='运行中' && allowed(current) &&
            !abort.signal.aborted && (!t.spec.auto || report(state,{...t,rule:t.spec.rule},slot,clock()).text===text);
        };
        if (!valid()) {status='CANCELLED'; throw Error(status);}
        const receipt=await send(t.destination,text,operation,{task:t,slot,signal:abort.signal,valid});
        if (receipt?.status==='denied') status='DENIED';
        if (receipt?.status==='partial') status='PARTIAL';
        if (receipt?.status==='cancelled') status='CANCELLED';
        if (receipt?.message_ids?.length) ack=fingerprint(JSON.stringify(receipt.message_ids));
        if (receipt?.status==='confirmed') status='CONFIRMED';
        if (receipt?.status==='failed') status='FAILED';
      } catch { /* No blind retries after an ambiguous transport failure. */ }
      active.delete(t.id);
      atomic(()=>{
        if (status==='DENIED' && t.spec.analyze) {
          const current=get(t.id,t.scope);
          if (current && current.version===t.version && !current.removed) {
            current.status='已暂停'; current.version++; current.sync='待同步'; save(current);
          }
        }
        sql('UPDATE delivery_log SET state=?,acknowledgement=? WHERE task=? AND slot=?').run(status,ack,t.id,slot);
        sql("UPDATE runs SET status=? WHERE task=? AND slot=? AND status='DISPATCHING'").run(status,t.id,slot);
      });
      if (t.spec.auto) {
        try { rmSync(join(state,'approved-reports',binding(t,slot)+'.json'),{force:true}); } catch { /* Operator cleanup also covers offline files. */ }
      }
    }
  }
  return {handle,tick,syncNative,close:()=>db.close()};
}
