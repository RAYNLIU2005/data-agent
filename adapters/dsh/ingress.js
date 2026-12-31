import { createScheduledAnalyst } from './scheduled-analyst.js';
import { sendTaskCard } from '../feishu/scheduled-publisher.js';
import { mountScheduling } from './scheduling.js';
import { admissionWindowMs } from '../../packages/authorization/turn-grants.js';
import analyst from '#analyst';
import { QueryCoveragePlan, wideQuestion } from '../../packages/query/query-coverage.js';
import { calendarContext } from '../../packages/query/business-calendar.js';
import { ChartEvidence, chartTransportReady, textOnlyRequest } from '../../packages/evidence/chart-evidence.js';
import { classify, modelEfforts, modelSelection } from './effort.js';
import { boundReplyChat, matchesThread, topicResolver } from '../feishu/topics.js';
import { explicitAdsScope } from '../../domains/marketing/ads-scope.js';
import { traceId } from './query-trace.js';
import { join } from 'node:path';
import { addressedSource } from './profile.js';
import { parseCsvCommand, parseCsvRequest } from '../feishu/csv-export.js';
import { wantsAnalysisCsv } from '../feishu/analysis-csv.js';
import { admit, key, ownsChatBinding, resetChatConversation, wantsKpiCards } from './conversation.js';
import { buildRequestContent } from './request-context.js';

function matchesAdmittedChat(message, request, bot) {
  const {chat, referrer} = message;
  if (request.scope === 'dm') return chat.ref.id === request.chat;
  const parent = {id: request.chat, type: request.chatType};
  const parentKey = `${bot}|${parent.id}`;
  if (chat.bot !== bot || message.key !== `${bot}|${request.id}` || referrer.chatId !== parent.id || referrer.chatType !== parent.type) return false;
  if (!request.root) return chat.key === parentKey && chat.ref.id === parent.id && chat.ref.type === parent.type;
  return matchesThread(chat.ref, parent, request.root) && chat.parent === parentKey
    && chat.rootMessage === `${bot}|${request.root}` && chat.key === `${bot}|${chat.ref.id}`;
}

export function mountIngress({
  ctx,
  display,
  opts,
  mark,
  admitWork,
  grants,
  life,
  cwd,
  outputRequests,
  admitted,
  presentation,
  sourceContinuity,
  ui,
  audit,
  csvAgent,
  install,
  auditSkills,
  marketSkillName,
  loadMarketContext
}) {
  const {
    owner,
    output
  } = analyst;
  const analyze=process.env.DATA_AGENT_SCHEDULE_ANALYSIS===analyst.id ?
    createScheduledAnalyst({ctx,opts,cwd,admitted,grants,install,auditSkills,display,loadMarketContext,
      sourceContinuity,presentation,audit,analyst,explicitAdsScope}) : undefined;
  const schedule = mountScheduling(ctx, {
    ...opts, analyze, schedulePreset:process.env.DATA_AGENT_CLOCK_PRESET, scheduleCwd:cwd,
    nativeEnabled:process.env.DATA_AGENT_NATIVE_SCHEDULE===analyst.id,
    scheduleCards:process.env.DATA_AGENT_SCHEDULE_CARDS===analyst.id
  }, mark, admitWork, life);
  const events = new Map(),
    queues = new Map();
  const resolve = topicResolver(join(opts.state, 'topic-aliases-v1'));
  ctx.effect(() => ctx.im.sources.provide(addressedSource));
  ctx.on('satori/receive', s => {
    const v = admit(s, opts, resolve);
    if (!v || events.has(v.id)) return;
    const now = Date.now();
    for (const [id, r] of events) if (r.expires < now) events.delete(id);
    if (events.size >= 512) events.delete(events.keys().next().value);
    const requestId = traceId(opts.bot, v);
    events.set(v.id, {
      ...v,
      requestId,
      expires: Math.min(v.createdAt + admissionWindowMs, now + admissionWindowMs)
    });
    audit(requestId, {
      stage: 'feishu_ingress',
      status: 'accepted'
    });
  }, {
    prepend: true
  });
  ctx.on('im/message', async (e, next) => {
    if (e.bot.id !== opts.bot) return next();
    const m = e.message,
      r = events.get(m.referrer?.messageId);
    if (!r || r.expires < Date.now() || !matchesAdmittedChat(m, r, opts.bot) || r.sender !== m.sender.id || r.eventId && r.eventId !== m.referrer?.event_id || !m.addressed) {
      if (r) audit(r.requestId, {
        stage: 'identity_validation',
        status: 'blocked'
      });
      return {
        kind: 'ignored'
      };
    }
    if (analyst.binding === 'probe' && r.scope === 'dm' && r.chat === opts.chat && r.sender === opts.user && r.text === opts.command) return next();
    const done = {
      kind: 'handled',
      by: owner
    };
    if (!r.text) {
      await e.reply('我在，请直接问我一个问题。', {
        operationId: owner + ':empty:' + r.id
      });
      return done;
    }
    const release = admitWork();
    if (!release) {
      events.delete(r.id);
      audit(r.requestId, {
        stage: 'orchestrator',
        status: 'reload-draining'
      });
      await e.reply(analyst.updating, {
        operationId: owner + ':updating:' + r.id
      });
      return done;
    }
    let retained = false;
    try {
      events.delete(r.id);

      let destination = m.chat;
      if (r.scope === 'group' && !r.root) {
        try {
          destination = boundReplyChat(m, await ctx.im.threadChat(m.chat.key, m.key));
        } catch {
          destination = undefined;
        }
        if (destination?.ref.type !== 'thread') {
          mark('chat-in', {
            scope: r.scope,
            status: 'topic-unavailable',
            trace_id: r.requestId
          });
          audit(r.requestId, {
            stage: 'orchestrator',
            status: 'topic-unavailable'
          });
          return done;
        }
        if (life.signal.aborted || Date.now() >= r.expires) return done;
      }
      const reply = destination.key === m.chat.key ? e.reply : (content, options) => ctx.im.send(destination.key, content, {
        ...options,
        quote: m.key
      });
      if (life.signal.aborted || Date.now() >= r.expires) return done;
      const scheduled = schedule(r,destination);
      if (scheduled && !scheduled.question) {
        if (scheduled.text) {
          const operationId=owner+':schedule:'+r.id;
          const receipt=process.env.DATA_AGENT_MANAGEMENT_CARDS===analyst.id ?
            await sendTaskCard(e.bot,destination,scheduled.text,operationId,AbortSignal.any([
              life.signal,AbortSignal.timeout(Math.max(1,r.expires-Date.now()))
            ])) : undefined;
          if (!receipt || receipt.status==='failed') await reply(scheduled.text,{operationId});
          else audit(r.requestId,{stage:'schedule_card',status:receipt.status});
        }
        return done;
      }
      if (scheduled) r.text=scheduled.question;
      const analysisCsv = wantsAnalysisCsv(r.text);
      const csvIntent = parseCsvRequest(r.text);
      const csv = parseCsvCommand(r.text) ?? (!analysisCsv && csvIntent?.args ? csvIntent : null);
      const startsNew = r.text === '/new';
      const conversationKey = scheduled ? key(r)+':schedule:'+scheduled.task+':'+scheduled.version : key(r);
      if (!startsNew && !csv && ctx.im.sessions.deliveredTo(conversationKey, m.key)) return done;
      const csvEvent = destination.key === m.chat.key ? e : {...e, reply, destination};
      if (csv) {
        audit(r.requestId, {
          stage: 'csv_dispatch',
          status: 'accepted',
          scope: r.scope
        });
        await csvAgent.dispatch(csvEvent, {
          ...r,
          trace: event => audit(r.requestId, event)
        }, csv);
        return done;
      }
      const ack = startsNew || analyst.preload ? undefined : ui.begin(e, r.id, reply);
      const run = async () => {
        const started = Date.now();
        const {
          requestId
        } = r;
        if (startsNew) {
          if (life.signal.aborted || Date.now() >= r.expires) return {
            kind: 'ignored'
          };
          const notice = await resetChatConversation(ctx.im.sessions, e, r, destination);
          const next = r.scope === 'group' ? ' 请在本话题内回复并 @ 我继续。' : '';
          await reply(notice + next, {
            operationId: owner + ':new-reply:' + m.key
          });
          mark('chat-in', {
            scope: r.scope,
            status: 'new-conversation',
            trace_id: requestId
          });
          return done;
        }
        try {
          await ack;
          if (life.signal.aborted || Date.now() >= r.expires) throw Error('FEISHU_EVENT_EXPIRED');
          audit(requestId, {
            stage: 'identity_validation',
            status: 'verified'
          });
          const existing = r.scope === 'group' ? ctx.im.sessions.get(conversationKey) : undefined;
          if (existing && !ownsChatBinding(existing, destination, r)) throw Error('INVALID_TOPIC_SESSION');
          const rec = await ctx.im.sessions.ensure({
            key: conversationKey,
            owner,
            composition: {
              agentPreset: analyst.preset,
              ...modelSelection(),
              cwd,
              restrict: {
                allow: []
              }
            },
            chat: destination.key,
            bindings: [{
              chat: destination.key,
              home: true,
              writable: true
            }],
            output
          });
          admitted.add(rec.sessionId);
          const liveAgent = await ctx.im.sessions.agent(rec.sessionId);
          install(liveAgent);
          auditSkills(liveAgent);
          await display.attach(liveAgent.session);
          const marketContext = analyst.preload ? await loadMarketContext(liveAgent, requestId, r.expires) : undefined;
          if (analyst.preload) await ui.begin(e, r.id, reply, marketSkillName);
          const taskScope = csvIntent && !analysisCsv ? undefined : explicitAdsScope(r.text);
          const calendar = calendarContext(r.text, r.createdAt);
          const supported = await modelEfforts(ctx.llm, life.signal);
          const decision = csvIntent && !analysisCsv ? {
            level: 'low',
            team: false,
            source: 'scoped'
          } : taskScope ? {
            level: 'high',
            team: false,
            source: 'scoped'
          } : await classify(ctx, rec.sessionId, r.text, life.signal, supported, display.unnamed(liveAgent.session));
          await display.name(liveAgent.session, e, r, decision.summary, life.signal, Boolean(scheduled));
          life.signal.throwIfAborted();
          if (Date.now() >= r.expires) throw Error('FEISHU_EVENT_EXPIRED');
          const chartEvidence = new ChartEvidence();
          const chartSuppressed = textOnlyRequest(r.text);
          const chartReady = !chartSuppressed && chartTransportReady(e.bot);
          const requestedPie = analyst.requestPie && chartReady && /(?:环形图|环图|饼图|donut|pie chart)/iu.test(r.text) && !/(?:不要|不用|无需|别)\s*(?:画|显示|使用|生成)?\s*(?:原生)?\s*(?:环形图|环图|饼图)/u.test(r.text);
          const requestedKpis = analyst.requestKpis && wantsKpiCards(r.text);
          const pendingAnalysisCsv = analysisCsv || csvIntent ? new Map() : undefined;
          const facts = {
            marketContextLoaded: analyst.preload,
            pendingAnalysisCsv,
            id: r.id,
            eventId: r.eventId,
            requestId,
            trace: event => audit(requestId, event),
            scope: r.scope,
            chat: r.chat,
            sender: r.sender,
            expires: r.expires,
            csvEvent,
            analysisResults: analysisCsv || csvIntent ? new Map() : undefined,
            question: r.text + '\n\n' + calendar,
            rawQuestion: r.text,
            decision: {...decision, supported},
            taskScope,
            chartEvidence,
            coverage: new QueryCoveragePlan(!taskScope && wideQuestion(r.text))
          };
          if (outputRequests.size >= 512) throw Error('TOO_MANY_ACTIVE_REQUESTS');
          grants.enqueue(rec.sessionId, m.key, facts, r.expires);
          outputRequests.set(r.id, {
            release,
            requestId,
            chartEvidence,
            chartReady,
            chartSuppressed,
            requestedKpis,
            requestedPie,
            pendingAnalysisCsv,
            csvEvent,
            replyChat: destination.key,
            id: r.id,
            scope: r.scope,
            chat: r.chat,
            sender: r.sender,
            expires: r.expires,
            ...(opts.knowledgeService ? {
              knowledgeOrigin: {
                tenant: opts.tenant,
                principal: r.sender,
                scope: r.scope,
                chat: r.chat
              }
            } : {})
          });
          const content = buildRequestContent({
            r,
            marketContext,
            calendar,
            csvIntent,
            analysisCsv,
            csvAgent,
            taskScope,
            sourceContinuity,
            rec,
            facts,
            chartReady,
            requestedKpis,
            requestedPie,
            m,
            ctx
          });
          audit(requestId, {
            stage: 'request_context_creation',
            status: 'success',
            started
          });
          await e.deliver(rec.sessionId, {
            mode: 'followup',
            media: false,
            trigger: m,
            content
          });
          retained = true;
          mark('chat-in', {
            scope: r.scope,
            status: 'delivered',
            trace_id: requestId
          });
          return {
            ...done,
            sessions: [rec.sessionId]
          };
        } catch (error) {
          retained = false;
          outputRequests.delete(r.id);
          ui.end(m.key);
          mark('chat-in', {
            scope: r.scope,
            status: 'delivery-failed',
            trace_id: requestId,
            error_name: error?.name,
            error_code: error?.message
          });
          audit(requestId, {
            stage: 'orchestrator',
            status: 'delivery_failed',
            code: error?.message,
            error_name: error?.name,
            started
          });
          if (error?.code === analyst.fence + '_TOOL_SCOPE_STALE') {
            const help = csvIntent ? ' 可直接用 /csv schema.table 导出当前可访问的全部行和列，或开启新对话后让 Agent 处理。' : '';
            await reply('这个分析会话仍保留更新前的工具。请发送 /new 开启新对话，再重发请求。' + help, {
              operationId: owner + ':stale:' + m.key
            });
            return done;
          }
          await reply(error?.message === 'FEISHU_EVENT_EXPIRED' ? '本条消息的查询凭证已过期。请重发问题，以便重新核验权限。' : '本条消息未能进入分析会话。请稍后重发。', {
            operationId: owner + ':failed:' + r.id
          });
          return done;
        }
      };
      const task = (queues.get(conversationKey) ?? Promise.resolve()).catch(() => {}).then(run);
      queues.set(conversationKey, task);
      try {
        return await task;
      } finally {
        if (queues.get(conversationKey) === task) queues.delete(conversationKey);
      }
    } finally {
      if (!retained) release();
    }
  }, {
    prepend: true
  });
}
