import { metricText, cellText } from './metric-display.js';
import { validate, reportModelSchema } from '../contracts/contracts.js';
// All channels consume the same block model. Never evaluate model supplied markup.
const safe = x => String(x ?? '—');
const md = x => safe(x).replace(/[&<>]/g, c => ({
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;'
})[c]).replace(/[\\|`*_~#\[\]{}!]/g, '\\$&').replace(/\r?\n/g, ' ');
const html = x => safe(x).replace(/[&<>"']/g, c => ({
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;'
})[c]);
const status = {
  descriptive: '描述性发现',
  inferred: '推断',
  hypothesis: '待验证假设',
  conflict: '证据冲突',
  unknown: '未知'
};
const cover = x => x === 'complete_returned_result' ? '完整返回结果（不代表源端全量）' : '返回完整性未确认';
const proof = e => [e.id, e.tool, e.execution_status, e.resource, e.request_id && '回执 ' + e.request_id, e.observed_at, e.ontology_version && '本体 ' + e.ontology_version, e.ontology_revision && '扩展 ' + e.ontology_revision].filter(Boolean).join(' · ');
const sqlFence = sql => sql.includes('```') ? '````sql\n' + sql + '\n````' : '```sql\n' + sql + '\n```';
export const sqlEvidence = e => typeof e.sql === 'string' && e.sql_provenance === 'actual_query_sql_tool_call' && e.tool === 'query_sql' ? sqlFence(e.sql + (Array.isArray(e.sql_parameters) && e.sql_parameters.length ? '\n\n-- parameters: ' + JSON.stringify(e.sql_parameters) : '')) : null;
const scopeLabels = {
  subject: '对象',
  objective: '目的',
  period: '期间',
  grain: '粒度',
  definition: '口径',
  source_note: '来源说明（Agent 陈述）',
  time_window: '明确时间边界',
  dimensions: '分析维度',
  filters: '筛选范围'
};
const fmtRef = c => c.dataset + '[' + c.row + '].' + c.column;
const unitHeader = c => c.label + (c.unit ? '（' + c.unit + '）' : '');
const insightLines = i => [i.title + '（候选洞察；' + i.interpretation.status + '）', '相关发现：' + i.finding_ids.join('、'), '解释：' + i.interpretation.text, ...(i.impact ? ['可能影响：' + i.impact] : []), ...(i.recommendation ? ['建议（条件：' + i.recommendation.conditions + '）：' + i.recommendation.action, '验证：' + i.recommendation.validation] : [])];
export function paragraphs(c) {
  switch (c.type) {
    case 'answer':
      return [c.text];
    case 'scope':
      return Object.entries(scopeLabels).filter(([k]) => c.scope[k] !== undefined).map(([k, v]) => v + '：' + (k === 'time_window' ? c.scope[k].start + ' 至 ' + c.scope[k].end_exclusive + '（末端不含；' + c.scope[k].timezone + '）' : Array.isArray(c.scope[k]) ? c.scope[k].join('、') : c.scope[k]));
    case 'kpis':
      return c.items.map(k => k.label + '：' + metricText(k.value) + ' ' + k.unit + '（' + (k.cell ? fmtRef(k.cell) : k.calculation) + '；' + (k.cell ? cover(k.source_status) : k.source_status) + '）');
    case 'calculations':
      return c.items.map(k => k.label + '：' + metricText(k.value) + ' ' + k.unit + '（' + k.operation + '；' + k.operands.map(fmtRef).join('、') + '；计算保留 ' + k.decimals + ' 位小数，展示两位）');
    case 'findings':
      return c.items.map(f => f.id + ' · ' + status[f.status] + '：' + f.text + '（依据 ' + f.refs.join('、') + '；Agent 陈述）');
    case 'insights':
      return c.items.flatMap(insightLines);
    case 'semantics':
      return c.items.map(s => s.node_id + ' · ' + s.ontology_version + (s.ontology_revision ? ' / ' + s.ontology_revision : '') + ' · ' + s.role + '（本体声明 ' + s.evidence_id + (s.ontology_evidence_status ? ' / ' + s.ontology_evidence_status : '') + (s.ontology_approval_status ? ' / ' + s.ontology_approval_status : '') + '）');
    case 'evidence':
      return c.items.length ? c.items.map(proof) : ['本次无可引用证据。'];
    case 'limitations':
      return c.items;
    default:
      return [];
  }
}
const headings = {
  scope: '统计范围与口径',
  kpis: '核心指标',
  calculations: '计算依据',
  findings: '业务发现',
  insights: '候选洞察与行动',
  semantics: '业务语义',
  evidence: '证据与来源',
  limitations: '限制与复核'
};
export function renderMarkdown(r, {
  channel = 'document',
  charts = false
} = {}) {
  validate(reportModelSchema, r);
  const sections = ['# ' + md(r.title)],
    sqlBlocks = [];
  for (const c of r.components) {
    if (c.type === 'chart') {
      // In Feishu the existing authenticated host validates the exact same binding
      // again before actually rendering. Documents keep the next exact table.
      if (channel === 'feishu' && charts) sections.push('```dsh-chart\n' + JSON.stringify(c.spec) + '\n```');
      continue;
    }
    if (c.type === 'table') {
      const header = c.columns.map(unitHeader);
      sections.push('## ' + md(c.title) + '\n\n' + md(cover(c.coverage)) + ' · ' + md(c.dataset_id) + ' / ' + md(c.evidence_id) + '\n\n' + (c.rows.length ? ['| ' + header.map(md).join(' | ') + ' |', '| ' + header.map(() => '---').join(' | ') + ' |', ...c.rows.map(row => '| ' + row.map((v, i) => md(cellText(v, c.columns[i]))).join(' | ') + ' |')].join('\n') : '查询返回无记录；不等同于业务为零。'));
      continue;
    }
    const ps = paragraphs(c).map(md);
    if (!ps.length) continue;
    const sqls = c.type === 'evidence' ? c.items.map(sqlEvidence).filter(Boolean) : [];
    if (sqls.length) sqlBlocks.push(...sqls);
    sections.push((headings[c.type] ? '## ' + headings[c.type] + '\n\n' : '') + (c.type === 'answer' ? ps.join('\n\n') : ps.map(x => '- ' + x).join('\n')));
  }
  if (sqlBlocks.length) sections.push('## 数据来源与复核 SQL\n\n' + sqlBlocks.join('\n\n'));
  return sections.join('\n\n');
}
// No scripts, external assets, HTML injection, textual chart specs, or hidden data.
// CSS bars and continuous, verified line series; exact table always follows.
function webChart(c) {
  const s = c.spec;
  if (s.view === 'comparison') {
    return '<figure><figcaption>' + html(s.title) + '</figcaption><table><thead><tr><th>类别</th><th>基期</th><th>本期</th></tr></thead><tbody>' + s.labels.map((label, i) => '<tr><td>' + html(label) + '</td><td>' + html(metricText(s.baseline_values[i])) + '</td><td>' + html(metricText(s.values[i])) + '</td></tr>').join('') + '</tbody></table></figure>';
  }
  if (s.type === 'line') {
    const min = Math.min(...s.values),
      max = Math.max(...s.values),
      span = max - min || 1;
    const points = s.values.map((v, i) => [3 + 94 * i / (s.values.length - 1), 5 + 90 * (max - v) / span]);
    if (max === min) points.forEach(p => p[1] = 50);
    const lines = points.slice(1).map(([x, y], i) => {
      const [a, b] = points[i],
        dx = x - a,
        dy = (y - b) / 3,
        length = Math.hypot(dx, dy),
        angle = Math.atan2(dy, dx) * 180 / Math.PI;
      return '<span class="line" style="left:' + a + '%;top:' + b + '%;width:' + length + '%;transform:rotate(' + angle + 'deg)"></span>';
    }).join('');
    const dots = points.map(([x, y], i) => '<span class="dot" title="' + html(s.labels[i] + ': ' + metricText(s.values[i]) + ' ' + s.unit) + '" style="left:' + x + '%;top:' + y + '%"></span>').join('');
    return '<figure><figcaption>' + html(s.title) + ' · ' + html(s.unit) + '</figcaption><div class="note">' + html(max) + '</div><div class="trend" role="img" aria-label="' + html(s.title) + '">' + lines + dots + '</div><div class="note">' + html(min) + '</div><div class="axis"><span>' + html(s.labels[0]) + '</span><span>' + html(s.labels.at(-1)) + '</span></div></figure>';
  }
  const m = Math.max(1, ...s.values.map(Math.abs)),
    mixed = s.values.some(v => v < 0) && s.values.some(v => v > 0),
    negative = s.values.every(v => v <= 0);
  return '<figure><figcaption>' + html(s.title) + '</figcaption>' + s.labels.map((l, i) => {
    const v = s.values[i],
      w = Math.abs(v) / m * (mixed ? 50 : 100),
      axis = mixed ? 50 : negative ? 100 : 0,
      left = v < 0 ? axis - w : axis;
    return '<div class="barrow"><span>' + html(l) + '</span><div class="track" style="--axis:' + axis + '%"><div class="bar" style="left:' + left.toFixed(4) + '%;width:' + w.toFixed(4) + '%"></div></div><b>' + html(metricText(v)) + ' ' + html(s.unit) + '</b></div>';
  }).join('') + '</figure>';
}
export function renderHtml(r) {
  validate(reportModelSchema, r);
  const content = r.components.map(c => {
    if (c.type === 'chart') return webChart(c);
    if (c.type === 'table') return '<section><h2>' + html(c.title) + '</h2><p class="note">' + html(cover(c.coverage)) + ' · ' + html(c.dataset_id) + ' / ' + html(c.evidence_id) + '</p>' + (c.rows.length ? '<div class="overflow"><table><thead><tr>' + c.columns.map(k => '<th>' + html(unitHeader(k)) + '</th>').join('') + '</tr></thead><tbody>' + c.rows.map(row => '<tr>' + row.map((v, i) => '<td>' + html(cellText(v, c.columns[i])) + '</td>').join('') + '</tr>').join('') + '</tbody></table></div>' : '<p>查询返回无记录；不等同于业务为零。</p>') + '</section>';
    const ps = paragraphs(c);
    return '<section>' + (headings[c.type] ? '<h2>' + html(headings[c.type]) + '</h2>' : '') + (c.type === 'answer' ? '<p class="answer">' + html(ps[0]) + '</p>' : '<ul>' + ps.map(p => '<li>' + html(p) + '</li>').join('') + '</ul>') + '</section>';
  }).join('');
  return '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>' + html(r.title) + '</title><style>body{font:16px/1.65 system-ui,sans-serif;color:#162234;max-width:1000px;margin:48px auto;padding:0 24px}h1{font-size:32px;line-height:1.2}h2{font-size:20px;margin-top:28px;border-bottom:1px solid #dce4eb;padding-bottom:8px}.answer{font-size:20px;font-weight:600}ul{padding-left:24px}.note{color:#516479}.overflow{overflow:auto}table{border-collapse:collapse;width:100%;font-variant-numeric:tabular-nums}th,td{text-align:left;padding:8px 12px;border-bottom:1px solid #dce4eb}th{background:#edf3f7}figure{margin:24px 0}figcaption{font-weight:600;margin-bottom:10px}.barrow{display:grid;grid-template-columns:minmax(100px,1fr) 2fr minmax(70px,auto);gap:12px;align-items:center;margin:9px 0}.track{height:12px;position:relative;background:#eef2f6}.track:after{content:"";position:absolute;left:var(--axis,0%);height:100%;border-left:1px solid #64748b}.bar{position:absolute;height:100%;background:#2b6c9c}.trend{position:relative;aspect-ratio:3/1;border:1px solid #dce4eb;background:repeating-linear-gradient(to bottom,#fff 0,#fff 24%,#e6edf3 24%,#e6edf3 25%)}.line{position:absolute;height:2px;background:#2b6c9c;transform-origin:left center}.dot{position:absolute;width:8px;height:8px;border-radius:50%;background:#2b6c9c;transform:translate(-50%,-50%)}.axis{display:flex;justify-content:space-between;color:#516479}@media(max-width:550px){.barrow{grid-template-columns:1fr 1fr}.barrow .track{grid-column:1/-1;grid-row:2}}@media print{body{margin:0}section{break-inside:auto}tr{break-inside:avoid}}</style><body><h1>' + html(r.title) + '</h1>' + content + '</body></html>';
}
export function renderReport(r, channel, options = {}) {
  if (r?.type !== 'ReportModel' || !Array.isArray(r.components)) throw Error('REPORT_MODEL_REQUIRED');
  if (channel === 'web') return {
    media_type: 'text/html',
    text: renderHtml(r)
  };
  if (channel === 'document' || channel === 'feishu') return {
    media_type: 'text/markdown',
    text: renderMarkdown(r, {
      channel,
      charts: options.charts === true
    })
  };
  throw Error('REPORT_CHANNEL_UNSUPPORTED');
}
