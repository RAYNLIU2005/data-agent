import { createRequire } from 'node:module';
import { randomBytes } from 'node:crypto';
import { mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { local, nextSlot, latestSlot, parseSpec } from './calendar.js';
import { binding, report } from './report.js';

export const help = [
  '定时任务 · 北京时间 · 仅当前聊天',
  '示例：每天上午9点帮我分析昨日订单',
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
const describe = t => [t.id,t.status,t.spec.cycle,t.spec.clock,t.spec.auto?'自动报告（需上游授权供数）':'提醒后本人执行',t.spec.question].join(' · ');
const reply = text => ({text});
const id = () => randomBytes(6).toString('hex');
export const scopeKey = (opts,r) => JSON.stringify([opts.tenant,opts.bot,r.scope,r.chat,r.sender]);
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
  function handle({scope,destination,message,text}, now=Date.now()) {
    return atomic(()=>{
      sql('DELETE FROM seen WHERE expires<=?').run(now);
      sql("DELETE FROM tasks WHERE json_extract(body,'$.status')='草稿' AND json_extract(body,'$.expires')<=?").run(now);
      if (!sql('INSERT OR IGNORE INTO seen VALUES(?,?)').run(JSON.stringify([scope,message]),now+300000).changes) return {};
      if (/^(?:查看)?我的定时任务$/.test(text)) {
        return reply(list(scope).map(t=>describe(t).slice(0,90)).join('\n') || '当前聊天没有你的定时任务。');
      }
      const [,op,key,rest] = actions.exec(text) ?? [];
      let t = key && get(key,scope);
      if (key && !t) return reply('当前聊天没有你的这个任务。');
      if (!op || op==='修改') {
        const spec = parseSpec(op ? rest ?? '' : text.replace(/^(?:[/]定时\s*|以后|请)/u,''));
        if (!spec || t?.status==='草稿' || !spec.auto && /(?:告警|预警|超过.*通知)/.test(spec.question)) return reply(help);
        if (list(scope).length>=20) return reply('本聊天已达个人任务上限，请删除不用的任务。');
        const draft = {id:id(),scope,destination:t?.destination ?? destination,spec,status:'草稿',version:1,
          replace:t?.id,base:t?.version,expires:now+600000};
        save(draft);
        return reply(describe(draft)+'\n仅发送到'+(t?'原聊天位置':'本聊天位置')+'，下次 '+local(nextSlot(spec,now))+' 北京时间。'+
          (spec.auto?'只发送外部已授权指标，未配置数据源不会出报。':'到点仅提醒，不会自动查询。')+
          '\n10 分钟内回复 确认 '+draft.id+' 或 取消 '+draft.id+(spec.auto?'':'，试查请回复 执行 '+draft.id));
      }
      if (rest) return reply(help);
      if (op==='详情') return reply(describe(t)+'\n版本 '+t.version+(t.status==='运行中'?' · 下次 '+local(t.next)+' 北京时间':''));
      if (op==='历史') return reply(sql('SELECT * FROM runs WHERE task=? ORDER BY slot DESC LIMIT 10').all(key)
        .map(r=>local(r.slot)+' v'+r.revision+' '+r.status).join('\n') || '暂无定时执行记录。');
      if (op==='执行') {
        if (t.spec.auto) return reply('自动报告由上游按计划时点供数。请用普通问数消息重新查询。');
        return {question:t.spec.question,task:t.id,version:t.version};
      }
      if (op==='取消' && t.status==='草稿') {
        sql('DELETE FROM tasks WHERE id=?').run(key);
        return reply('已取消草稿。');
      }
      if (op==='确认' && t.status==='草稿') {
        const old = t.replace && get(t.replace,scope);
        if (t.replace && old?.version!==t.base) return reply('原任务已变化，请重新修改。');
        const same = list(scope).find(x=>x.status!=='草稿' && x.id!==t.replace && JSON.stringify(x.spec)===JSON.stringify(t.spec));
        if (same) return reply('已有相同任务 '+same.id);
        sql('DELETE FROM tasks WHERE id=?').run(key);
        t = {id:old?.id ?? key,scope,destination:t.destination,spec:t.spec,version:(old?.version ?? 0)+1,
          status:old?.status ?? '运行中',next:nextSlot(t.spec,now)};
      } else if (t.status==='草稿') return reply('请确认或取消草稿。');
      else if (op==='删除') {
        t.deleteBefore = now+300000;
        save(t);
        return reply('5 分钟内回复 确认删除 '+key+'，将清除任务与历史。');
      } else if (op==='确认删除' && t.deleteBefore>now) {
        sql('DELETE FROM tasks WHERE id=? OR json_extract(body,\'$.replace\')=?').run(key,key);
        sql('DELETE FROM runs WHERE task=?').run(key);
        return reply('已删除 '+key);
      } else if (op==='暂停' || op==='恢复') {
        const status = op==='暂停'?'已暂停':'运行中';
        if (status!==t.status) {
          t.status=status; t.version++; delete t.deleteBefore;
          t.next=nextSlot(t.spec,now);
        }
      } else return reply(help);
      save(t);
      return reply(describe(t)+(t.status==='运行中'?'\n下次 '+local(t.next)+' 北京时间':''));
    });
  }

  function claim(now, allowed) {
    return atomic(()=>{
      sql("UPDATE runs SET status='UNCERTAIN' WHERE status='DISPATCHING' AND slot<?").run(now-7200000);
      const due = sql("SELECT body FROM tasks WHERE json_extract(body,'$.status')='运行中' AND json_extract(body,'$.next')<=? ORDER BY json_extract(body,'$.next')").all(now);
      for (const row of due) {
        const t=JSON.parse(row.body);
        if (!allowed(t)) continue;
        const slot=latestSlot(t.spec,now);
        const late=now-slot;
        let payload;
        if (late>=3600000) payload={status:'MISSED'};
        else if (t.spec.auto) payload=report(state,{...t,rule:t.spec.rule},slot,now);
        else payload={text:'定时提醒 #'+t.id+' · '+local(slot)+' 北京时间\n创建人请回复 执行 '+t.id+' 按回复当天查询，或 详情 '+t.id+' 查看任务。'};
        if (payload.status==='WAITING' && late<900000) continue;
        if (payload.status==='DENIED') t.status='已暂停';
        t.next=nextSlot(t.spec,now);
        save(t);
        const result=sql('INSERT OR IGNORE INTO runs VALUES(?,?,?,?)').run(t.id,slot,t.version,payload.status==='WAITING'?'NO_DATA':payload.status ?? 'DISPATCHING');
        sql('DELETE FROM runs WHERE task=? AND slot<?').run(t.id,now-90*86400000);
        if (result.changes && payload.text) return {t,slot,text:payload.text};
      }
    });
  }
  async function tick(send,allowed,clock=Date.now) {
    for(let i=0;i<20;i++){
      const job=claim(clock(),allowed);
      if (!job) return;
      const {t,slot,text}=job;
      let status='UNCERTAIN';
      try {
        const receipt=await send(t.destination,text,'data-agent:'+t.id+':'+slot);
        if (receipt?.status==='confirmed') status='CONFIRMED';
        if (receipt?.status==='failed') status='FAILED';
      } catch { /* No blind retries after an ambiguous transport failure. */ }
      if (t.spec.auto) {
        try { rmSync(join(state,'approved-reports',binding(t,slot)+'.json'),{force:true}); } catch { /* Operator cleanup also covers offline files. */ }
      }
      sql("UPDATE runs SET status=? WHERE task=? AND slot=? AND status='DISPATCHING'").run(status,t.id,slot);
    }
  }
  return {handle,tick,close:()=>db.close()};
}
