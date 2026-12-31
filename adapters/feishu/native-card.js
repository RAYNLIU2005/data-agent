import { metricText, isMeasure } from '../../packages/analysis-model/metric-display.js';
import { deliveryExpired, transportSignal } from '../../packages/authorization/delivery-window.js';
import { decimalCalculation } from '../../packages/evidence/decimal-math.js';
import { chartNumber } from '../../packages/evidence/chart-binding.js';
import { paragraphs, sqlEvidence } from '../../packages/analysis-model/renderers.js';
import { randomUUID, createHash } from 'node:crypto';
import { enclosingChat, isGroupChat } from './topics.js';
// This adapter transforms only host-validated values. Model-supplied card JSON is never accepted.
const text = s => ({
  tag: 'plain_text',
  content: String(s)
});
const md = (content, text_size) => ({
  tag: 'markdown',
  content,
  ...(text_size ? {
    text_size
  } : {})
});
const escape = s => String(s).replace(/[&<>*_[\]()`~#|!\\]/g, ch => '&#' + ch.codePointAt(0) + ';');
export const chartMarker = () => `DSHNATIVECHART${randomUUID().replaceAll('-', '')}`;
export function shortLabels(labels, max = 28) {
  const used = new Set();
  return labels.map((label, i) => {
    const chars = [...label];
    let s = chars.length <= max ? label : chars.slice(0, max - 1).join('') + '…';
    if (used.has(s)) {
      const suffix = ` (${i + 1})`;
      s = [...s].slice(0, max - suffix.length).join('') + suffix;
      while (used.has(s)) s += '·';
    }
    used.add(s);
    return s;
  });
}
const localCurrency = {
  CNY: '¥',
  HKD: 'HK$',
  USD: 'US$'
};
function formatted(value, unit) {
  if (value == null) return '—';
  const display = metricText(value);
  if (!/^-?[0-9,]+[.][0-9]{2}$/.test(display)) return display;
  if (Object.hasOwn(localCurrency, unit)) return (display.startsWith('-') ? '−' : '') + localCurrency[unit] + display.replace(/^-/, '');
  return display + (unit === '%' ? '%' : unit ? ' ' + unit : '');
}
function tableValue(value, column) {
  return isMeasure(value, column) ? formatted(value, column.unit) : String(value ?? '—');
}
function amountChange(value, unit) {
  return (value > 0 ? '+' : '') + formatted(value, unit);
}
export function chartCoverageNote(spec, period) {
  if (!period || spec.type !== 'line') return '';
  const month = period.label.replace(/^(\d{4})-(\d{2})$/, (_, y, m) => `${y}年${Number(m)}月`);
  const plotted = spec.labels.includes(period.label);
  return `${month}为未完结月份（查询结束 ${period.end_exclusive}，不含该日）${plotted ? '，图中以＊标注' : `，未纳入整月折线，当前已记录 ${formatted(period.value, spec.unit)}`}。`;
}
const compositionColors = ['#3569D4', '#11A180', '#D68122', '#865BC3', '#3E9BD0', '#CE5262', '#688B39', '#AD6B9B', '#497773', '#927041'];
function piePoints(spec) {
  if (spec.values.some(value => value < 0) || !spec.values.some(value => value > 0)) throw Error('NATIVE_CHART_COMPOSITION');
  return spec.labels.map((label, i) => ({
    label,
    value: spec.values[i]
  })).sort((a, b) => b.value - a.value);
}
function pieTotal(points) {
  return decimalCalculation('sum', points.map(point => point.value));
}
function shareText(value, total) {
  const share = decimalCalculation('ratio_percent', [value, total], 2);
  if (share === 0 && value > 0) return '<0.01%';
  if (share === 100 && value < total) return '>99.99%';
  return formatted(share, '%');
}
function compositionDetails(spec) {
  const points = piePoints(spec),
    total = pieTotal(points);
  return {
    columns: [{
      label: /状态码|status_code/i.test(spec.title + ' ' + spec.source?.label_column) ? '状态码' : '类别'
    }, {
      label: spec.unit ? `数值（${spec.unit}）` : '数值'
    }, {
      label: '占比'
    }],
    rows: points.map(({
      label,
      value
    }) => [label, value, shareText(value, total)])
  };
}
export function nativeChart(spec, period) {
  if (!['bar', 'line', 'pie'].includes(spec.type) || !spec.labels.length || spec.labels.length !== spec.values.length || !spec.values.every(Number.isFinite)) throw Error('NATIVE_CHART_INVALID');
  const labels = spec.type === 'line' ? spec.labels.map(l => l === period?.label ? l + '＊' : l) : shortLabels(spec.labels);
  const values = labels.map((label, i) => ({
    label,
    value: spec.values[i]
  }));
  const bar = spec.type === 'bar',
    pie = spec.type === 'pie';
  const title = {
    text: spec.title + (spec.unit ? `（${spec.unit}）` : '')
  };
  if (spec.view === 'comparison') {
    if (!bar || spec.baseline_values?.length !== labels.length || !spec.baseline_values.every(Number.isFinite)) throw Error('NATIVE_COMPARISON_INVALID');
    const groups = labels.flatMap((label, i) => [{
      label,
      period: '基期',
      value: spec.baseline_values[i]
    }, {
      label,
      period: '本期',
      value: spec.values[i]
    }]);
    return {
      tag: 'chart',
      height: '340px',
      chart_spec: {
        type: 'bar',
        title,
        data: {
          values: groups
        },
        xField: ['label', 'period'],
        yField: 'value',
        seriesField: 'period',
        stack: false,
        legends: {
          visible: true,
          orient: 'bottom'
        },
        color: ['#4D92F3', '#65BF80']
      }
    };
  }
  if (pie) {
    const points = piePoints(spec),
      names = shortLabels(points.map(point => point.label));
    const data = points.map((point, i) => ({
      ...point,
      label: names[i]
    }));
    return {
      tag: 'chart',
      height: '264px',
      chart_spec: {
        type: 'pie',
        title,
        data: {
          values: data
        },
        categoryField: 'label',
        valueField: 'value',
        outerRadius: 0.94,
        innerRadius: 0.57,
        label: {
          visible: false
        },
        legends: {
          visible: true,
          orient: 'bottom',
          position: 'middle'
        },
        color: compositionColors.slice(0, points.length),
        indicator: {
          visible: true,
          fixed: true,
          trigger: 'none',
          gap: 3,
          title: {
            visible: true,
            autoLimit: true,
            autoFit: true,
            fitPercent: 0.92,
            style: {
              text: formatted(pieTotal(points)),
              fontSize: 22,
              fontWeight: 600
            }
          },
          content: [{
            visible: true,
            autoLimit: true,
            style: {
              text: spec.unit ? `合计 · ${spec.unit}` : '合计',
              fontSize: 12
            }
          }]
        }
      }
    };
  }
  const signed = bar && (spec.view === 'change' || spec.values.some(v => v < 0));
  const colors = {
    减少: '#C94B4B',
    增加: '#2C936E',
    持平: '#717680'
  };
  const directions = Object.keys(colors).filter((_, i) => spec.values.some(x => (x < 0 ? 0 : x > 0 ? 1 : 2) === i));
  const chartValues = signed ? values.map(v => ({
    ...v,
    change: v.value < 0 ? '减少' : v.value > 0 ? '增加' : '持平'
  })) : values;
  return {
    tag: 'chart',
    height: `${bar ? Math.min(920, Math.max(260, 48 * labels.length + 100)) : 320}px`,
    ...(signed ? {} : {
      color_theme: 'brand'
    }),
    chart_spec: {
      type: spec.type,
      ...(bar ? {
        direction: 'horizontal'
      } : {}),
      title,
      data: {
        values: chartValues
      },
      xField: bar ? 'value' : 'label',
      yField: bar ? 'label' : 'value',
      ...(signed ? {
        seriesField: 'change',
        color: {
          type: 'ordinal',
          domain: directions,
          range: directions.map(key => colors[key])
        },
        stack: false,
        axes: [{
          orient: 'bottom',
          type: 'linear',
          includeZero: true
        }, {
          orient: 'left',
          type: 'band'
        }],
        legends: {
          visible: true,
          orient: 'bottom'
        }
      } : {})
    }
  };
}
export function kpiRows(items) {
  const result = [];
  for (let i = 0; i < items.length; i += 2) {
    const columns = items.slice(i, i + 2).map(k => {
      const rows = [md(escape(k.label), 'notation'), md('**' + escape(formatted(k.value, k.unit)) + '**', 'heading-2')];
      if (k.comparison) {
        const {
          value,
          change,
          change_percent
        } = k.comparison;
        const arrow = change < 0 ? '↓ ' : change > 0 ? '↑ ' : '',
          color = change < 0 ? 'red' : change > 0 ? 'green' : 'grey';
        const percent = change_percent == null ? '' : formatted(Math.abs(change_percent), '%') + ' · ';
        rows.push(md(`<font color='${color}'>${escape(arrow + percent + amountChange(change, k.unit))}</font>`), md(escape('基期 ' + formatted(value, k.unit)), 'notation'));
      }
      return {
        tag: 'column',
        width: 'weighted',
        weight: 1,
        vertical_align: 'top',
        padding: '8px',
        background_style: 'grey-50',
        elements: rows
      };
    });
    result.push({
      tag: 'column_set',
      flex_mode: 'none',
      horizontal_spacing: '8px',
      columns
    });
  }
  return result;
}
function fold(title, elements) {
  return {
    tag: 'collapsible_panel',
    expanded: false,
    header: {
      title: text(title),
      width: 'fill'
    },
    elements
  };
}
export function nativePanel(title, content) {
  return fold(title, [md(escape(content))]);
}
function replaceMarker(el, markers, seen, state) {
  if (el?.tag !== 'markdown' || typeof el.content !== 'string') return [el];
  const segments = el.content.split(/\n\n/),
    out = [];
  let pending = [];
  const flush = () => {
    if (pending.length) {
      const {
        element_id,
        ...other
      } = el;
      out.push({
        ...other,
        content: pending.join('\n\n')
      });
      pending = [];
    }
  };
  for (const segment of segments) {
    const key = segment.trim();
    if (!markers.has(key)) {
      pending.push(segment);
      continue;
    }
    flush();
    if (seen.has(key)) throw Error('NATIVE_CHART_MARKER_DUPLICATE');
    seen.add(key);
    const value = markers.get(key),
      spec = value.spec ?? value;
    out.push(nativeChart(spec, value.period));
    if (spec.type === 'pie') out.push(state.tables++ < 5 ? compositionTable(spec) : md(tableDetails(compositionDetails(spec))));
  }
  flush();
  return out;
}
export function enhanceCard(card, markers, report, kpis) {
  if (card?.schema !== '2.0' || !Array.isArray(card.body?.elements)) throw Error('NATIVE_CARD_BASE_INVALID');
  const next = structuredClone(card),
    seen = new Set();
  const state = {
    tables: next.body.elements.filter(el => el.tag === 'table').length
  };
  next.body.elements = next.body.elements.flatMap(el => replaceMarker(el, markers, seen, state));
  if (seen.size !== markers.size) throw Error('NATIVE_CHART_MARKER_UNRESOLVED');
  if (report?.type === 'ReportModel') {
    const title = report.title,
      scope = report.components.find(c => c.type === 'scope')?.scope;
    if (typeof title === 'string' && title.trim()) next.header = {
      ...(next.header ?? {}),
      template: 'blue',
      title: text(title.slice(0, 160)),
      ...(scope?.time_window ? {
        subtitle: text(`${scope.time_window.start.slice(0, 10)} 至 ${scope.time_window.end_exclusive.slice(0, 10)}（末端不含；${scope.time_window.timezone}）`)
      } : scope?.period ? {
        subtitle: text(scope.period.slice(0, 120))
      } : {})
    };
    const items = report.components.find(c => c.type === 'kpis')?.items;
    if (items?.length) {
      next.body.elements.unshift(...kpiRows(items));
    }
  } else if (kpis?.length) next.body.elements.unshift(...kpiRows(kpis));else if (markers.size === 1) {
    const value = markers.values().next().value,
      spec = value.spec ?? value;
    next.header = {
      ...(next.header ?? {}),
      title: text(spec.title),
      template: 'blue'
    };
  }
  next.config = {
    ...next.config,
    enable_forward: false
  };
  validateNative(next);
  return next;
}
export function nativeTable(component) {
  const columns = component.columns.map((c, i) => ({
    name: 'c' + i,
    display_name: c.label,
    data_type: 'text',
    width: 'auto',
    horizontal_align: component.rows.some(row => chartNumber(row[i]) !== undefined) ? 'right' : 'left'
  }));
  const rows = component.rows.map(row => Object.fromEntries(row.map((v, i) => ['c' + i, tableValue(v, component.columns[i])])));
  if (!rows.length) return md('本次查询无返回记录。');
  return {
    tag: 'table',
    columns,
    rows,
    page_size: Math.min(5, rows.length),
    row_height: 'auto',
    header_style: {
      bold: true,
      background_style: 'grey'
    }
  };
}
function compositionTable(spec) {
  const details = compositionDetails(spec);
  const table = nativeTable(details);
  return {
    ...table,
    page_size: Math.min(10, details.rows.length)
  };
}
function tableDetails(table) {
  return table.rows.map(row => table.columns.map((c, i) => `${c.label} ${tableValue(row[i], c)}`).join(' · ')).map(escape).join('\n');
}
function tableLayout(table) {
  const selected = table.primary_columns?.map(key => table.columns.findIndex(c => c.key === key)) ?? table.columns.slice(0, 4).map((_, i) => i);
  if (selected.length === table.columns.length) return [nativeTable(table)];
  const main = {
    columns: selected.map(i => table.columns[i]),
    rows: table.rows.map(row => selected.map(i => row[i]))
  };
  return [nativeTable(main), fold('查看完整明细', [md(tableDetails(table))])];
}
function comparisonTable(spec) {
  const differences = spec.values.map((value, i) => decimalCalculation('difference', [value, spec.baseline_values[i]]));
  const total = decimalCalculation('sum', differences);
  const contribution = differences.every(value => value <= 0) && total < 0 || differences.every(value => value >= 0) && total > 0;
  const columns = [{
    label: '类别'
  }, {
    label: '变化金额',
    unit: spec.unit
  }, ...(contribution ? [{
    label: '净变化贡献',
    unit: '%'
  }] : [])];
  return nativeTable({
    columns,
    rows: spec.labels.map((label, i) => [label, differences[i], ...(contribution ? [decimalCalculation('ratio_percent', [differences[i], total], 2)] : [])])
  });
}
function timeSubtitle(scope) {
  const window = scope?.time_window;
  if (!window) return scope?.period?.slice(0, 120);
  const chinese = date => date.replace(/^(\d{4})-(\d{2})-(\d{2}).*/, (_, y, m, d) => `${y}年${Number(m)}月${Number(d)}日`);
  const timezone = window.timezone === 'Asia/Shanghai' ? '北京时间' : window.timezone;
  if ([window.start, window.end_exclusive].every(value => /T00:00:00(?:Z|[+-]\d{2}:\d{2})$/.test(value))) {
    const end = new Date(Date.parse(window.end_exclusive.slice(0, 10)) - 86400000).toISOString().slice(0, 10);
    return `${chinese(window.start)}至${chinese(end)}（${timezone}）`;
  }
  return `${window.start} 至 ${window.end_exclusive}（结束时刻不含，${timezone}）`;
}
const businessText = s => s.replace(/\*\*([^*\n]+)\*\*|__([^_\n]+)__/g, (_, a, b) => a ?? b).replace(/(^|[：:\s])(?:\*\*|__)(?=\p{L})/gu, '$1');
const headings = {
  answer: '核心发现',
  scope: '统计口径',
  calculations: '计算依据',
  findings: '业务洞察',
  insights: '建议进一步分析',
  semantics: '业务语义',
  evidence: '查询证据',
  limitations: '数据来源与覆盖'
};
const businessParagraphs = c => c.type === 'findings' ? c.items.map(f => (f.status === 'hypothesis' ? '待验证：' : f.status === 'inferred' ? '推断：' : '') + f.text) : c.type === 'insights' ? c.items.flatMap(i => [i.recommendation ? i.recommendation.action : i.interpretation.text]) : paragraphs(c);
export function structuredNativeCard(report, policy) {
  if (report?.type !== 'ReportModel' || !Array.isArray(report.components)) throw Error('NATIVE_REPORT_REQUIRED');
  const elements = [],
    technical = [],
    scope = report.components.find(c => c.type === 'scope')?.scope;
  let nativeCharts = 0,
    tables = 0;
  const sqls = new Set();
  for (const c of report.components) {
    if (c.type === 'kpis') {
      elements.push(...kpiRows(c.items));
      continue;
    }
    if (c.type === 'chart') {
      const entry = {
        index: policy.diagnostics.length + 1,
        type: c.spec.type,
        status: 'rejected'
      };
      nativeCharts++;
      const started = performance.now();
      policy.diagnostics.push(entry);
      const proof = policy.verify(JSON.stringify(c.spec), c.spec);
      if (!proof.request_id) {
        entry.code = proof.code ?? 'CHART_EVIDENCE_MISMATCH';
        entry.duration_ms = Math.round(performance.now() - started);
        nativeCharts--;
        continue;
      }
      entry.request_id = proof.request_id;
      try {
        elements.push(nativeChart(c.spec, proof.partial_period));
        entry.status = 'native_prepared';
        entry.duration_ms = Math.round(performance.now() - started);
      } catch {
        entry.code = 'CHART_NATIVE_CONFIGURATION';
        nativeCharts--;
        continue;
      }
      const coverage = chartCoverageNote(c.spec, proof.partial_period);
      if (coverage) elements.push(md(escape(coverage), 'notation'));
      if (c.spec.type === 'pie') {
        if (tables < 5) {
          elements.push(compositionTable(c.spec));
          tables++;
        } else elements.push(md(tableDetails(compositionDetails(c.spec))));
        continue;
      }
      if (c.spec.view === 'comparison' && tables < 5) {
        elements.push(comparisonTable(c.spec));
        tables++;
      }
      elements.push(fold('查看完整图表标签和数值', [md(c.spec.labels.map((l, i) => escape(l) + '：' + escape(c.spec.view === 'comparison' ? '基期 ' + formatted(c.spec.baseline_values[i], c.spec.unit) + ' · 本期 ' + formatted(c.spec.values[i], c.spec.unit) : amountChange(c.spec.values[i], c.spec.unit))).join('\n'))]));
      continue;
    }
    if (c.type === 'table') {
      if (c.detail_only) {
        technical.push(md('**' + escape(c.title) + '**\n' + tableDetails(c)));
        continue;
      }
      elements.push(md('**' + escape(businessText(c.title)) + '**'));
      if (++tables <= 5) elements.push(...tableLayout(c));else elements.push(fold('查看明细', [md(c.rows.map(r => r.map(escape).join(' · ')).join('\n'))]));
      continue;
    }
    const ps = businessParagraphs(c);
    if (!ps.length) continue;
    const prose = ps.map(s => escape(businessText(s))).join('\n');
    const section = [md(c.type === 'answer' ? prose : '**' + escape(headings[c.type] ?? '分析说明') + '**\n' + prose)];
    if (c.type === 'evidence') {
      technical.push(...section);
      for (const e of c.items) {
        const sql = sqlEvidence(e);
        if (sql && !sqls.has(sql)) {
          sqls.add(sql);
          technical.push(md(sql));
        }
      }
    } else if (c.detail_only || ['scope', 'calculations', 'semantics'].includes(c.type)) technical.push(...section);else if (c.type === 'limitations') {
      const notes = ps.filter(note => !note.startsWith('统计范围和业务口径由 Agent'));
      if (notes.length) elements.push(md('**数据来源与覆盖**\n' + notes.map(note => escape(businessText(note))).join('\n'), 'notation'));
    } else elements.push(...section);
  }
  if (scope?.source_note) elements.push(md(escape('数据来源 ' + scope.source_note), 'notation'));
  if (technical.length) elements.push({
    tag: 'hr'
  }, fold('查看统计口径与证据', technical));
  const card = {
    schema: '2.0',
    config: {
      update_multi: true,
      enable_forward: false,
      width_mode: 'default'
    },
    header: {
      title: text(report.title),
      template: 'blue',
      ...(timeSubtitle(scope) ? {
        subtitle: text(timeSubtitle(scope))
      } : {})
    },
    body: {
      direction: 'vertical',
      padding: '12px',
      vertical_spacing: 'medium',
      elements
    }
  };
  return {
    nativeCard: validateNative(card),
    nativeCharts,
    images: 0
  };
}
export function validateNative(card) {
  if (card.schema !== '2.0' || !Array.isArray(card.body?.elements) || card.body.elements.length === 0) throw Error('NATIVE_CARD_INVALID');
  let count = 0;
  const walk = (list, depth) => {
    if (depth > 5) throw Error('NATIVE_CARD_DEPTH');
    for (const e of list) {
      count++;
      if (!e || typeof e.tag !== 'string') throw Error('NATIVE_CARD_ELEMENT');
      if (e.tag === 'table' && depth !== 0) throw Error('NATIVE_TABLE_NESTED');
      if (e.tag === 'column_set') {
        if (!Array.isArray(e.columns) || !e.columns.every(x => x.tag === 'column')) throw Error('NATIVE_COLUMNS');
        walk(e.columns, depth + 1);
      }
      if (Array.isArray(e.elements)) walk(e.elements, depth + 1);
    }
  };
  walk(card.body.elements, 0);
  if (count > 200 || Buffer.byteLength(JSON.stringify({
    msg_type: 'interactive',
    content: JSON.stringify(card)
  })) > 28500) throw Error('NATIVE_CARD_SIZE');
  return card;
}
const idPattern = /^om_[\w-]{1,128}$/;
export function nativeBinding(activity, io, bot) {
  const chat = activity.trigger?.chat,
    ref = activity.trigger?.referrer;
  if (!chat?.ref || !ref || !idPattern.test(ref.messageId) || ref.chatId !== enclosingChat(chat.ref)?.id || chat.key !== io.chat || chat.bot !== bot?.id || !bot.id.startsWith('lark:') || !(chat.ref.type === 'direct' || isGroupChat(chat.ref))) return;
  const thread = chat.ref.type === 'thread' ? '' : activity.trigger.thread?.id ?? ref.threadId ?? '';
  if (thread && thread !== ref.threadId && thread !== ref.rootId) return;
  return {
    target: {
      chat: chat.ref,
      referrer: ref,
      ...(thread ? {
        thread
      } : {})
    },
    quote: ref.messageId,
    operation: createHash('sha256').update(JSON.stringify([bot.id, chat.key, thread, ref.messageId, 'v38-final'])).digest('hex').slice(0, 48)
  };
}
export async function dispatchNative(card, activity, io, bot) {
  const b = nativeBinding(activity, io, bot);
  if (!b || typeof bot.sendPayload !== 'function') return {
    status: 'preflight_failed'
  };
  validateNative(card);
  try {
    if (deliveryExpired(activity)) return {status:'expired'};
    const part = await bot.sendPayload({
      msg_type: 'interactive',
      content: card
    }, b.target, {
      index: 0,
      previous: [],
      quote: b.quote,
      options: {
        idempotencyKey: b.operation,
        signal: transportSignal(activity)
      }
    });
    return idPattern.test(part?.id ?? '') ? {
      status: 'confirmed',
      message_ids: [part.id]
    } : {
      status: 'uncertain'
    };
  } catch (error) {
    const e = bot.classify?.(error) ?? error;
    return {
      status: e?.published === 'no' ? 'rejected' : 'uncertain',
      code: 'NATIVE_SEND_FAILED'
    };
  }
}
