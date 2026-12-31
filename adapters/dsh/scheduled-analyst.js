import { randomUUID,createHash } from 'node:crypto';
import { executionWindowMs } from '../../packages/authorization/turn-grants.js';
import { calendarContext } from '../../packages/query/business-calendar.js';
import { QueryCoveragePlan,wideQuestion } from '../../packages/query/query-coverage.js';
import { ChartEvidence } from '../../packages/evidence/chart-evidence.js';
import { verifyConfirmation } from '../feishu/scheduled-identity.js';
import { sendTaskCard } from '../feishu/scheduled-publisher.js';
import { structuredNativeCard } from '../feishu/native-card.js';
import { matchesThread } from '../feishu/topics.js';
import { buildRequestContent } from './request-context.js';

function destination(ctx,c) {
  const chat=ctx.im.chat(c.destination);
  if (!chat || chat.key!==c.destination || chat.bot!==c.bot || chat.key!==c.bot+'|'+chat.ref?.id) return;
  if (c.root ? !matchesThread(chat.ref,chat.ref.parent,c.root) || chat.ref.parent.id!==c.chat :
    chat.ref.type!=='direct' || chat.ref.id!==c.chat) return;
  return chat;
}

// A clock receipt never grants tools. The runner owns one fresh session and one input per slot.
export function createScheduledAnalyst({ctx,opts,cwd,admitted,grants,install,auditSkills,display,
  loadMarketContext,sourceContinuity,presentation,audit,analyst,explicitAdsScope,verify=verifyConfirmation}) {
  return async ({task,context:c,operationId,signal,valid})=>{
    const sid='session-'+randomUUID();
    const requestId=createHash('sha256').update(operationId).digest('hex').slice(0,32);
    const expires=Date.now()+executionWindowMs;
    const live=()=>!signal.aborted && Date.now()<expires && valid();
    const trace=event=>audit(requestId,event);
    const denied={status:'denied'};
    let dispose,agent,turn,answer,ended=false,scopeHash,changed=false;
    let wake;
    const cancelled=new Promise(resolve=>{wake=resolve;});
    const cancel=()=>{
      wake();
      try { agent?.cancel?.({kind:'user'}); } catch { /* grant also checks the abort signal */ }
    };
    try {
      const controller=ctx.get('sessionController');
      if (!controller || !live() || !destination(ctx,c) || c.bot!==opts.bot || c.tenant!==opts.tenant ||
          c.sqlEligibility!=='REQUIRE_VERIFIED_CONFIRMATION' || !await verify(c,task,opts.appSecret,signal)) return denied;
      const text=task.spec.question;
      const calendar=calendarContext(text,c.slot);
      const taskScope=explicitAdsScope(text);
      if (taskScope) throw Error('SCOPED_SAMPLE_REQUIRES_INTERACTIVE');
      const facts={
        id:requestId,requestId,confirmation:task.confirmation,scheduled:{receipts:new Set()},
        trace,scope:c.root?'group':'dm',chat:c.chat,sender:c.creator,expires,
        question:text+'\n\n'+calendar,rawQuestion:text,taskScope,chartEvidence:new ChartEvidence(),
        coverage:new QueryCoveragePlan(!taskScope && wideQuestion(text)),
        checkScope(objects,truncated) {
          const hash=createHash('sha256').update(JSON.stringify(objects.map(o=>[o.schema,o.object_name]).sort())).digest('hex');
          scopeHash??=hash;
          if (!objects.length || truncated || scopeHash!==hash || !live()) changed=true;
          if (changed) throw Error('SCHEDULE_SCOPE_CHANGED');
        }
      };
      const authorized=async()=>{
        if (!live() || changed) return false;
        const check=await opts.lookup(facts,signal,'list_authorized_objects',{});
        if (!check?.ok && !changed && !['denied','authentication_failed'].includes(check?.status))
          throw Error('DISCOVERY_UNAVAILABLE');
        return check?.ok && scopeHash && !changed && live();
      };
      trace({stage:'schedule_start',task_id:task.id,status:'verified'});
      if (!await authorized()) return denied;
      admitted.add(sid);
      await controller.create({sessionId:sid,agentPreset:analyst.preset,cwd});
      if (!live()) return {status:'cancelled'};
      const resolved=await controller.resolveAgent(sid);
      if (!live()) return {status:'cancelled'};
      if (resolved?.agent?.session?.id!==sid) throw Error('SESSION_MISMATCH');
      agent=resolved.agent;
      install(agent);
      auditSkills(agent);
      await display.attach(agent.session);
      const marketContext=analyst.preload ? await loadMarketContext(agent,requestId,expires) : undefined;
      const content=buildRequestContent({r:{text,scope:facts.scope},marketContext,calendar,taskScope,
        sourceContinuity,rec:{sessionId:sid},facts,chartReady:true,ctx});
      content.push({type:'text',text:'本轮为定时自动分析。必须用 query_sql 获取本期证据。优先用 prepare_presentation 和 plan_presentation 生成含图表与表格的报告，最终只回复 [[analysis-report]]。无法生成结构化报告时给出简洁的纯文本结论和口径。不要导出文件或指定收件人。'});
      const message={role:'user',id:randomUUID(),source:{kind:'schedule'},content};
      const observe=(type,data)=>{
        if (type==='assistant/message') {
          turn=data.turn;
          answer=data.interrupted?undefined:data.message?.content?.filter(b=>b.type==='text').map(b=>b.text).join('\n').trim();
        } else ended=data.turn===turn && data.reason?.kind==='completed';
      };
      if (!live()) return {status:'cancelled'};
      dispose=grants.enqueueScheduled(sid,message.id,facts,signal,live,observe);
      signal.addEventListener('abort',cancel,{once:true});
      agent.followup(message);
      await Promise.race([agent.whenIdle(),cancelled]);
      if (!live()) return {status:'cancelled'};
      if (changed || facts.scheduled.denied) return denied;
      if (!ended || !answer || !facts.scheduled.receipts.size) throw Error('NO_VERIFIED_REPORT');
      const structured=presentation.structuredReport(sid,turn,facts.id,answer,true);
      if (structured?.status==='unavailable') throw Error('INVALID_REPORT');
      const body=structured?.report ? structuredNativeCard(structured.report,{
        diagnostics:[],verify:(_,spec)=>facts.chartEvidence.verify(spec)
      }).nativeCard : answer;
      if (!await verify(c,task,opts.appSecret,signal) || !await authorized()) return denied;
      const chat=destination(ctx,c);
      if (!chat || !live()) return {status:'cancelled'};
      trace({stage:'schedule_report',task_id:task.id,status:'ready',turn});
      const receipt=await sendTaskCard(ctx.im.bot(c.destination),chat,body,operationId,signal);
      trace({stage:'schedule_delivery',task_id:task.id,status:receipt.status,turn});
      return receipt;
    } catch {
      trace({stage:'schedule_report',task_id:task.id,status:'failed'});
      return {status:signal.aborted?'cancelled':changed?'denied':'failed'};
    } finally {
      signal.removeEventListener('abort',cancel);
      dispose?.();
      admitted.delete(sid);
      presentation.drop(sid);
    }
  };
}
