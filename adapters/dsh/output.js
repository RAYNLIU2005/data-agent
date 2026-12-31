import { deliveryExpired, withDeadline } from '../../packages/authorization/delivery-window.js';
import analyst from '#analyst';
import { deliverReport, visibleReportText } from '../feishu/report-delivery.js';
import { chartDeclarations, hasDuplicateChartKeys } from '../../packages/evidence/chart-evidence.js';
import { publishBound } from '../feishu/renderer/index.js';
import { deliverAnalysisCsv } from '../feishu/analysis-csv.js';
import { boundReplyChat, isGroupChat } from '../feishu/topics.js';
export function mountOutput({
  ctx,
  opts,
  mark,
  outputRequests,
  life,
  audit,
  expired,
  outcome,
  exportCsv,
  presentation,
  ui
}) {
  const {
    output
  } = analyst;
  function deliverySignal(deadline, signal) {
    if (!Number.isSafeInteger(deadline) || Date.now() >= deadline) return AbortSignal.abort();
    return AbortSignal.any([signal, AbortSignal.timeout(Math.max(0, deadline - Date.now()))]);
  }
  ctx.effect(() => ctx.im.outputs.register({
    id: output,
    begin(_initial, io) {
      return {
        update() {},
        async end(a) {
          const sid = a.session?.sessionId,
            mid = a.trigger?.referrer?.messageId;
          const request = outputRequests.get(mid);
          const requestId = request?.requestId;
          const trace = {
            session: sid,
            turn: a.turn,
            message_id: mid,
            trace_id: requestId
          };
          const started = Date.now();
          try {
            const source = a.trigger?.chat;
            const destination = boundReplyChat(a.trigger, source?.key === io.chat ? source : ctx.im.chat(io.chat));
            if (!destination || destination.key !== io.chat || destination.bot !== opts.bot || request && request.replyChat !== io.chat) {
              mark('chat-reply', {...trace, turn_status: a.status, status: 'unbound'});
              audit(requestId, {stage: 'feishu_send', turn: a.turn, status: 'unbound', started});
              return;
            }
            // Render for the verified destination while preserving the original host relay and message identity.
            if (destination !== source) a = {...a, trigger: {...a.trigger, chat: destination}};
            if (request?.deadline <= Date.now()) expired.set(sid, a.turn);
            const safeOutcome = outcome(a);
            const rendered = expired.get(sid)===a.turn ? safeOutcome : withDeadline(safeOutcome, request?.deadline);
            let sent,
              fallbackText,
              chartPolicy,
              answer = rendered,
              structured;
            const record = (stage, status, started, code) => audit(requestId, {
              stage,
              status,
              started,
              code,
              turn: a.turn
            });
            if (rendered.status === 'done' && rendered.stopKind !== 'blocked' && !expired.has(sid)) {
              let bundle;
              try {
                const originalFinal = visibleReportText(rendered);
                structured = presentation.structuredReport(sid, a.turn, mid, originalFinal, request?.chartReady === true, {
                  requestedKpis: request?.requestedKpis === true,
                  requestedPie: request?.requestedPie === true && !chartDeclarations(originalFinal).count
                });
                const final = (structured?.text ?? originalFinal) + (structured || /```sql\b/i.test(originalFinal) ? '' : presentation.sqlEvidence?.(sid, a.turn, mid) ?? '');
                if (structured) {
                  answer = {
                    ...rendered,
                    segments: [{
                      kind: 'text',
                      text: final
                    }]
                  };
                  mark('analysis-model', {
                    ...trace,
                    status: structured.status,
                    analysis_id: structured.analysis?.id,
                    components: structured.report?.components.map(c => c.type)
                  });
                }
                const chart = chartDeclarations(final);
                if (chart.count) {
                  const diagnostics = [];
                  if (chart.removed) diagnostics.push({
                    status: 'rejected',
                    code: 'CHART_FENCE_NOT_TOP_LEVEL',
                    count: chart.removed
                  });
                  answer = {
                    ...rendered,
                    segments: [{
                      kind: 'text',
                      text: chart.text
                    }]
                  };
                  chartPolicy = {
                    diagnostics,
                    record,
                    report: structured?.report,
                    kpis: structured?.kpis,
                    withoutCharts: text => chartDeclarations(text, true).text,
                    verify(raw, spec) {
                      if (!request?.chartReady) return {
                        code: 'CHART_TRANSPORT_UNAVAILABLE'
                      };
                      if (!structured?.report && hasDuplicateChartKeys(raw)) return {
                        code: 'CHART_DUPLICATE_KEY'
                      };
                      if (chart.count > 3) return {
                        code: 'CHART_LIMIT'
                      };
                      const since = Date.now();
                      const proof = request.chartEvidence.verify(spec);
                      audit(requestId, {
                        stage: 'chart_validation',
                        turn: a.turn,
                        started: since,
                        status: proof.request_id ? 'verified' : 'rejected',
                        code: proof.code,
                        request_id: proof.request_id
                      });
                      return proof;
                    }
                  };
                }
                if ((structured?.report || structured?.kpis) && !chartPolicy) chartPolicy = {
                  diagnostics: [],
                  record,
                  report: structured.report,
                  kpis: structured.kpis,
                  withoutCharts: text => chartDeclarations(text, true).text,
                  verify: () => ({
                    code: 'CHART_TRANSPORT_UNAVAILABLE'
                  })
                };
                if (!structured) record('chart_decision', chart.count ? 'agent_selected' : request?.chartSuppressed ? 'explicit_no_chart' : !request?.chartReady ? 'platform_unavailable' : request.chartEvidence.noChartReason(), started);
                if (structured || chart.count || presentation.prefersAgentAnswer(sid, a.turn, mid) && final.trim()) {
                  // Untyped SQL observations can include diagnostics that do not represent the answer.
                  mark('presentation-reply', {
                    ...trace,
                    status: 'agent-answer-selected'
                  });
                  audit(requestId, {
                    stage: 'response_presentation',
                    turn: a.turn,
                    status: 'agent-answer-selected',
                    started
                  });
                } else {
                  fallbackText = presentation.fallbackMarkdown?.(sid, a.turn, mid);
                  bundle = presentation.finish(sid, a.turn, mid);
                  if (bundle) audit(requestId, {
                    stage: 'response_presentation',
                    turn: a.turn,
                    status: bundle.report.completion_status,
                    started
                  });
                }
              } catch (error) {
                if (visibleReportText(rendered).trim() === '[[analysis-report]]') answer = {
                  ...rendered,
                  segments: [{
                    kind: 'text',
                    text: '本轮结构化报告生成失败。请重试或要求普通文字结果。'
                  }]
                };
                mark('presentation-reply', {
                  ...trace,
                  status: 'compose-failed'
                });
                audit(requestId, {
                  stage: 'response_presentation',
                  turn: a.turn,
                  status: 'failed',
                  code: error.message,
                  started
                });
              }
              if (bundle) {
                let bot;
                try {
                  bot = ctx.im.bot(io.chat);
                } catch {}
                if (typeof bot?.sendPayload === 'function') {
                  const receipt = await presentation.publish(bundle, rendered, io, bot, opts.bot);
                  mark('presentation-reply', {
                    ...trace,
                    ...receipt
                  });
                  const renderStatus = receipt.status === 'render_failed' ? 'failed' : receipt.status === 'unbound' || receipt.status === 'busy' ? 'skipped' : 'rendered';
                  audit(requestId, {
                    stage: 'card_renderer',
                    turn: a.turn,
                    status: renderStatus,
                    started
                  });
                  if (!['render_failed', 'unbound', 'busy', 'rejected'].includes(receipt.status)) sent = {
                    ...receipt,
                    adapter: 'presentation',
                    ...(analyst.binding === 'probe' ? {} : {
                      card: true
                    })
                  };
                } else mark('presentation-reply', {
                  ...trace,
                  status: 'adapter-unavailable'
                });
              }
            }
            if (!sent) {
              if (!structured && visibleReportText(rendered).trim() === '[[analysis-report]]') answer = {
                ...rendered,
                segments: [{
                  kind: 'text',
                  text: '本轮结构化报告未完成，无法确认报告内容。请重试或要求普通文字结果。'
                }]
              };
              const fallback = fallbackText ? {
                ...rendered,
                segments: [{
                  kind: 'text',
                  text: fallbackText
                }]
              } : answer;
              const publish = chartPolicy ? (ctx, activity, io, bot) => publishBound(ctx, activity, io, bot, chartPolicy) : publishBound;
              if (chartPolicy && isGroupChat(a.trigger?.chat?.ref)) {
                const native = await publishBound(ctx, fallback, io, opts.bot, {
                  ...chartPolicy,
                  nativeOnly: true
                });
                if (['confirmed', 'uncertain'].includes(native.status)) sent = native;
              }
              if (!sent) sent = await deliverReport(publish, ctx, fallback, io, opts.bot);
              if (chartPolicy?.kpis?.length) record('kpi_delivery', sent.native_kpis && sent.status === 'confirmed' ? 'confirmed' : sent.native_kpis ? sent.status : 'fallback', started);
              if (chartPolicy) mark('chart-delivery', {
                ...trace,
                status: sent.status,
                ...sent.chart_delivery
              });
            }
            // Optional trusted host service; never configured by Agent/tool input.
            // Only a confirmed structured delivery can become a temporary approval candidate.
            if (!deliveryExpired(rendered) && sent?.status === 'confirmed' && structured?.status === 'selected' && request?.knowledgeOrigin && opts.knowledgeService) {
              try {
                const offered = opts.knowledgeService.offer(request.knowledgeOrigin, structured.analysis);
                audit(requestId, {
                  stage: 'analysis_knowledge_offer',
                  turn: a.turn,
                  status: offered.status,
                  started
                });
              } catch {
                audit(requestId, {
                  stage: 'analysis_knowledge_offer',
                  turn: a.turn,
                  status: 'failed',
                  started
                });
              }
            }
            mark('chat-reply', {
              ...trace,
              turn_status: a.status,
              ...sent
            });
            audit(requestId, {
              stage: 'feishu_send',
              turn: a.turn,
              status: sent.status,
              started
            });
            await deliverAnalysisCsv({
              report: rendered.status === 'done' && rendered.stopKind !== 'blocked' && !expired.has(sid) && (analyst.binding === 'probe' || sent?.card === true) ? sent : undefined,
              request,
              exportCsv,
              signal: deliverySignal(request?.deadline, life.signal),
              onResult: (job, status) => audit(requestId, {
                stage: 'analysis_csv_delivery',
                turn: a.turn,
                status,
                request_id: job.requestId
              })
            });
          } finally {
            presentation.drop(sid, a.turn);
            outputRequests.delete(mid);
            request?.release();
            ui.end(a.trigger?.key);
          }
        }
      };
    }
  }));
}
