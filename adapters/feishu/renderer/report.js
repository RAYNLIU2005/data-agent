import { deliveryExpired } from '../../../packages/authorization/delivery-window.js';
import analyst from '#analyst';
import { h } from '@deepseek-ai/satori-element';
import { reportBlocks, finalText, pagesFor } from './feishu-output.js';
import { chartSpec, plot, stagedImage } from './report-chart.js';
import { chartMarker, enhanceCard, dispatchNative, nativeBinding, structuredNativeCard, chartCoverageNote } from '../native-card.js';
const p = s => h('p', s),
  panel = (s, nodes) => h('details', h('summary', s), ...nodes);
const noImage = '图表未随本次回复展示，数据见正文。';
function card(agentName, a, nodes) {
  const problem = a.stopKind === 'blocked' || a.status !== 'done';
  const title = problem ? '📊 ' + agentName + ' · 处理状态' : '📊 ' + agentName;
  const note = ['Agent: ' + agentName];
  const route = a.session?.composition;
  for (const [label, k] of [['Model', 'model'], ['Provider', 'provider']]) {
    const value = route?.[k];
    if (typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(value)) note.push(label + ': ' + value);
  }
  return h('message', h('meta', {
    name: 'prefer-expressive-mode',
    value: 'true'
  }), h('title', {
    theme: problem ? 'warning' : 'info'
  }, title), ...nodes, h('hr'), p(h('span', {
    color: 'muted'
  }, note.join(' | '))));
}
function visibleText(el) {
  return el.type === 'text' ? el.attrs.content : el.type === 'br' ? '\n' : el.children.map(visibleText).join('');
}
export async function buildReport(a, io, bot, render = plot, agentName = '飞书智能体', chartPolicy, native = false) {
  const markers = new Map();
  const source = finalText(a),
    target = {
      chat: a.trigger?.chat?.ref ?? {
        id: String(io.chat).split('|')[1],
        type: 'direct'
      }
    };
  let chunks = reportBlocks(source);
  const nodes = [];
  let pending = [],
    seen = 0,
    chars = 0,
    charts = 0,
    images = 0;
  const flush = () => {
    if (pending.length) nodes.push(panel('展开分析明细', pending));
    pending = [];
  };
  for (const b of chunks) {
    if (b.kind === 'chart') {
      flush();
      let spec, period;
      const entry = {
        index: ++charts,
        status: 'rejected'
      };
      chartPolicy?.diagnostics.push(entry);
      try {
        if (charts > 3) throw Error('CHART_LIMIT');
        spec = chartSpec(b.value, chartPolicy ? 96 : 36);
        entry.type = spec.type;
        if ((spec.source || spec.type === 'pie') && !chartPolicy) throw Error('CHART_SOURCE_UNAVAILABLE');
        if (chartPolicy) {
          const proof = chartPolicy.verify(b.value, spec);
          if (proof.code) throw Error(proof.code);
          entry.request_id = proof.request_id;
          period = proof.partial_period;
        }
        if (!bot || a.trigger?.chat?.bot !== bot.id || a.trigger.chat.key !== io.chat) throw Error('CHART_UNBOUND');
        entry.status = 'validated';
        if (native) {
          const marker = chartMarker();
          markers.set(marker, {
            spec,
            period
          });
          nodes.push(p(marker));
          entry.status = 'native_prepared';
        } else {
          const png = await render(spec);
          entry.status = 'rendered';
          const deliveryScope = chartPolicy ? a.trigger?.referrer?.messageId ?? '' : '';
          if (chartPolicy && !deliveryScope) throw Error('CHART_UNBOUND');
          const src = await stagedImage(bot, target, png, deliveryScope);
          entry.status = 'uploaded';
          nodes.push(h('img', {
            src,
            alt: spec.title
          }));
          images++;
        }
      } catch (error) {
        entry.code = /^CHART_[A-Z_]+$/.test(error.message) ? error.message : entry.status === 'rendered' ? 'CHART_UPLOAD_FAILED' : entry.status === 'validated' ? 'CHART_RENDER_FAILED' : 'CHART_INVALID_SPEC';
        if (!chartPolicy?.nativeOnly) nodes.push(p(noImage));
      }
      if (spec && !(native && spec.type === 'pie') && (!chartPolicy || ['uploaded', 'native_prepared'].includes(entry.status))) {
        const data = spec.labels.map((label, i) => label + '：' + spec.values[i] + (spec.unit ? ' ' + spec.unit : '')).join('\n');
        const coverage = chartCoverageNote(spec, period);
        if (coverage) nodes.push(p(coverage));
        nodes.push(panel('查看图表数据', [p(data)]));
      }
      continue;
    }
    if (b.kind === 'code') {
      flush();
      nodes.push(panel('查看代码 · ' + b.lang, b.nodes));
      continue;
    }
    const raw = b.nodes.map(visibleText).join('\n');
    if (b.kind === 'table') {
      flush();
      nodes.push(...b.nodes);
      continue;
    }
    if (raw.length > 650 || seen >= 4 || chars > 550) {
      pending.push(...b.nodes);
    } else {
      nodes.push(...b.nodes);
      seen++;
      chars += raw.length;
    }
  }
  flush();
  if (!nodes.length) nodes.push(p('本次没有可展示的报告正文。'));
  const full = card(agentName, a, nodes);
  if (!bot) {
    if (Buffer.byteLength(full.toString()) <= 8000) return {
      page: full,
      images
    };
    return {
      pages: chartPolicy ? chartFallback(a, chartPolicy) : pagesFor(source, a.status),
      images: 0
    };
  }
  // Validate the actual adapter/JSON wire body before publishing (dry-run never sends).
  try {
    const r = await bot.render(target, full);
    const w = r.payloads[0];
    if (r.mode !== 'card' || r.payloads.length !== 1 || w.msg_type !== 'interactive' || Buffer.byteLength(JSON.stringify({
      msg_type: 'interactive',
      content: JSON.stringify(w.content)
    })) > 28500) throw Error('size');
    if (native) {
      if (markers.size === 0 && !chartPolicy?.report && !chartPolicy?.kpis?.length) throw Error('NATIVE_NOT_NEEDED');
      return {
        nativeCard: enhanceCard(w.content, markers, chartPolicy?.report, chartPolicy?.kpis),
        images: 0,
        nativeCharts: markers.size,
        nativeKpis: chartPolicy?.kpis?.length ?? 0
      };
    }
    return {
      page: full,
      images
    };
  } catch {
    if (native) return {
      nativeFailed: true
    };
    if (chartPolicy) return {
      pages: chartFallback(a, chartPolicy),
      images: 0
    };
    return {
      pages: pagesFor(source, a.status),
      images: 0
    };
  }
}
function chartFallback(a, policy) {
  return pagesFor(policy.withoutCharts(finalText(a)) + (policy.kpis?.length && !policy.diagnostics.length ? '' : '\n\n图表未能随本次消息展示。'), a.status);
}
export async function publishReport(a, io, bot, render, agentName = '飞书智能体', chartPolicy) {
  let built;
  // The native-only group attempt may fall back to the existing folded delivery after a definite rejection.
  if (chartPolicy && (a.trigger?.chat?.ref?.type === 'direct' || chartPolicy.nativeOnly) && nativeBinding(a, io, bot) && typeof bot.sendPayload === 'function') {
    const buildStarted = Date.now();
    let native;
    try {
      native = chartPolicy.report ? structuredNativeCard(chartPolicy.report, chartPolicy) : await buildReport(a, io, bot, render, agentName, chartPolicy, true);
    } catch {
      native = {
        nativeFailed: true
      };
    }
    chartPolicy.record?.('native_component', native?.nativeCard ? 'built' : 'preflight_failed', buildStarted);
    if (native?.nativeCard) {
      const sendStarted = Date.now();
      const receipt = await dispatchNative(native.nativeCard, a, io, bot);
      chartPolicy.record?.('native_publish', receipt.status, sendStarted, receipt.code);
      if (receipt.status === 'confirmed' || receipt.status === 'uncertain') {
        const confirmed = receipt.status === 'confirmed';
        return {
          ...receipt,
          ...(analyst.binding === 'probe' ? {} : {
            card: true
          }),
          pages: 1,
          confirmed: confirmed ? 1 : 0,
          images: 0,
          native_charts: native.nativeCharts,
          ...(analyst.binding === 'probe' ? {} : {
            native_kpis: native.nativeKpis ?? 0
          }),
          chart_delivery: {
            blocks: chartPolicy.diagnostics,
            images_in_payload: 0,
            images_confirmed: 0,
            native_charts_in_payload: native.nativeCharts,
            native_charts_accepted: confirmed ? native.nativeCharts : 0,
            text_only_fallback: false,
            message_ids: receipt.message_ids ?? []
          }
        };
      }
      chartPolicy.diagnostics.push({
        status: 'native_rejected',
        code: receipt.code ?? 'NATIVE_PREFLIGHT_FAILED'
      });
    } else chartPolicy.diagnostics.push({
      status: 'native_not_prepared',
      code: 'NATIVE_PREFLIGHT_FAILED'
    });
    if (chartPolicy.nativeOnly) return {
      status: 'native_unavailable',
      pages: 0,
      confirmed: 0
    };
    if (chartPolicy.report) {
      let fallback;
      try {
        fallback = structuredNativeCard(chartPolicy.report, {
          diagnostics: [],
          verify: () => ({
            code: 'CHART_DISABLED_FOR_FALLBACK'
          })
        });
      } catch {/* Standard report below. */}
      if (fallback?.nativeCard) {
        const receipt = await dispatchNative(fallback.nativeCard, a, io, bot);
        if (['confirmed', 'uncertain'].includes(receipt.status)) return {
          ...receipt,
          ...(analyst.binding === 'probe' ? {} : {
            card: true
          }),
          pages: 1,
          confirmed: receipt.status === 'confirmed' ? 1 : 0,
          images: 0,
          chart_delivery: {
            blocks: chartPolicy.diagnostics,
            native_charts_accepted: 0,
            text_only_fallback: true
          }
        };
      }
    }
  }
  if (chartPolicy?.nativeOnly) return {
    status: 'native_unavailable',
    pages: 0,
    confirmed: 0
  };
  try {
    built = await buildReport(chartPolicy?.report ? {
      ...a,
      segments: [{
        kind: 'text',
        text: chartPolicy.withoutCharts(finalText(a))
      }]
    } : a, io, bot, render, agentName, chartPolicy);
  } catch {
    if (chartPolicy) built = {
      pages: chartFallback(a, chartPolicy),
      images: 0
    };else {
      built = {
        pages: pagesFor(finalText(a), a.status),
        images: 0
      };
    }
  }
  const pages = built.pages ?? [built.page];
  let confirmed = 0,
    last,
    ids = [];
  for (const page of pages) {
    try {
      if (deliveryExpired(a)) return {status:confirmed?'partial':'expired',confirmed,pages:pages.length,images:0};
      last = await io.send(page);
    } catch {
      last = {
        status: 'uncertain'
      };
    }
    if (last?.status !== 'confirmed') break;
    confirmed++;
    const messageId = last.message?.referrer?.messageId ?? last.handle?.id ?? last.id;
    if (typeof messageId === 'string' && /^om_[\w-]+$/.test(messageId)) ids.push(messageId);
  }
  const answer = {
    status: confirmed === pages.length ? 'confirmed' : confirmed ? 'partial' : last?.status ?? 'uncertain',
    ...(analyst.binding === 'probe' ? {} : {
      card: !built.pages && Boolean(bot)
    }),
    pages: pages.length,
    confirmed,
    images: built.images,
    compact: !!built.compact
  };
  if (chartPolicy) {
    answer.chart_delivery = {
      blocks: chartPolicy.diagnostics,
      images_in_payload: built.images,
      images_confirmed: confirmed === pages.length ? built.images : 0,
      text_only_fallback: Boolean(built.pages),
      message_ids: ids
    };
  }
  return answer;
}
