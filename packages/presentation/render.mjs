import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { rendererPython } from './python.js';
const imageScript = fileURLToPath(new URL('./render-image.py', import.meta.url));
const imageKey = /^img_[\w-]{6,256}$/u;
const plain = content => ({
  tag: 'plain_text',
  content
});
const div = content => ({
  tag: 'div',
  text: plain(content)
});
const panel = (title, elements) => ({
  tag: 'collapsible_panel',
  expanded: false,
  header: {
    title: plain(title)
  },
  elements
});
const header = (title, status) => ({
  title: plain(title),
  template: status === 'success' ? 'blue' : 'orange'
});
const integers = new Intl.NumberFormat('zh-CN', {
  maximumFractionDigits: 0
});
const display = (value, unit = '') => value === null ? '缺失' : value === undefined ? '' : `${Number.isSafeInteger(value) ? integers.format(value) : value}${unit ? `${unit === '%' ? '' : ' '}${unit}` : ''}`;
const length = text => [...text].length;
const clip = (text, cap) => length(text) > cap ? [...text].slice(0, cap - 1).join('') + '…' : text;
const format = (field, value) => {
  if (typeof value === 'number' && field.unit === '%') return display(value.toFixed(2), '%');
  if (typeof value === 'string' && field.unit && /^-?\d+(\.\d+)?$/u.test(value)) return display(value, field.unit);
  return display(value, typeof value === 'number' ? field.unit : '');
};
const joined = (...values) => values.filter(value => typeof value === 'string' && value.length).join('\n');
const graphNodes = (report, b) => b.nodes.map(id => ({
  id,
  label: report.blocks[id].title
}));
const graphEdges = (report, b) => b.edges.map(id => {
  const r = report.blocks[id];
  return {
    source: r.source_id,
    target: r.target_id,
    label: r.title,
    direction: r.direction,
    cardinality: r.cardinality
  };
});
function tableElements(block, preferences) {
  const {
    columns,
    rows,
    returned_rows,
    total_rows,
    truncated
  } = block;
  if (!rows.length) return [div(`${block.title}\n返回 0 条记录`)];
  const out = [];
  for (let start = 0; start < columns.length; start += preferences.max_columns) {
    const indices = start === 0 ? columns.slice(0, preferences.max_columns).map((_, i) => i) : [0, ...columns.slice(start, start + preferences.max_columns - 1).map((_, i) => start + i)];
    const fields = indices.map(i => columns[i]);
    let clipped = false;
    const cells = rows.slice(0, preferences.max_rows).map(row => Object.fromEntries(fields.map((field, i) => {
      const text = format(field, row[indices[i]]);
      clipped ||= length(text) > 85;
      return [`c${i}`, clip(text, 85)];
    })));
    const numeric = key => /^(?:number|numeric|integer|smallint|bigint|double precision|real|decimal|float)/u.test(key);
    out.push(div(joined(block.title, `显示 ${cells.length} / 返回 ${returned_rows} 条${total_rows === undefined ? '' : ` · 总计 ${total_rows} 条`}${truncated ? ' · 上游结果已截断' : ''}`, columns.length > preferences.max_columns ? `字段 ${indices.map(i => i + 1).join('、')} / 共 ${columns.length} 列` : '', block.order_by?.length ? `排序：${block.order_by.join('、')}` : '', clipped ? '长单元格已缩略' : '')));
    out.push({
      tag: 'table',
      page_size: Math.min(5, cells.length),
      freeze_first_column: fields.length > 3,
      columns: fields.map((field, i) => ({
        name: `c${i}`,
        display_name: field.label,
        data_type: 'text',
        width: fields.length > 3 ? '100px' : 'auto',
        horizontal_align: numeric(field.type) || rows.some(row => typeof row[indices[i]] === 'number') ? 'right' : 'left'
      })),
      rows: cells
    });
    if (start > 0) start--;
  }
  return out;
}
function metricElement(b) {
  const change = b.comparison;
  const unit = !change ? '' : change.kind === 'percentage_points' ? '百分点' : change.kind === 'relative_percent' ? '%' : b.unit;
  return div(joined(b.title + (b.value !== undefined ? `  ${display(b.value, b.unit)}` : ''), b.definition, b.formula && `公式：${b.formula}`, b.period && `周期：${b.period}`, b.grain && `粒度：${b.grain}`, b.dimensions.length ? `维度：${b.dimensions.join('、')}` : '', b.rules, b.definition_source && `来源：${b.definition_source}`, b.definition_status === 'declared' && b.mapping_status === 'unknown' && '以上为本体业务定义，目标表对应的物理映射仍待核验。', change && `基准${change.period ? `（${change.period}）` : ''} ${display(change.baseline, b.unit)} · 变化 ${display(change.value, unit)}`));
}
const compactMetric = b => b?.kind === 'metric' && b.value !== undefined && length(b.title) <= 22 && length(metricElement(b).text.content) <= 95;
function chartData(report, block) {
  const table = report.blocks[block.table_id];
  const x = table?.columns.findIndex(c => c.key === block.x_key);
  const y = table?.columns.findIndex(c => c.key === block.y_key);
  const series = block.series_key ? table?.columns.findIndex(c => c.key === block.series_key) : -1;
  if (!table || x < 0 || y < 0 || x === y || table.rows.length < 2 || table.rows.length > 24 || !block.refs.includes(table.id)) throw Error('INVALID_CHART_SOURCE');
  if (block.series_key && (series < 0 || series === x || series === y)) throw Error('INVALID_CHART_SERIES');
  const points = table.rows.map(row => ({
    x: row[x],
    y: row[y],
    ...(series >= 0 ? {
      series: row[series]
    } : {})
  }));
  if (!points.every(p => (block.type === 'scatter' ? Number.isFinite(p.x) : typeof p.x === 'string' && length(p.x) <= 80) && Number.isFinite(p.y) && (!block.series_key || typeof p.series === 'string' && length(p.series) <= 60))) throw Error('INVALID_CHART_POINT');
  return {
    points,
    xLabel: table.columns[x].label,
    yLabel: table.columns[y].label
  };
}
function vchart(block, points, xLabel, yLabel) {
  const type = block.type;
  if (!['bar', 'line', 'pie', 'scatter', 'area'].includes(type)) throw Error('UNSUPPORTED_VCHART');
  const values = points.map(point => ({
    ...point
  }));
  const axes = type === 'bar' ? [{
    orient: 'bottom',
    zero: true,
    title: {
      visible: true,
      text: joined(yLabel, block.unit).replace('\n', ' · ')
    }
  }] : type === 'pie' ? undefined : [{
    orient: 'left',
    title: {
      visible: true,
      text: joined(yLabel, block.unit).replace('\n', ' · ')
    }
  }, {
    orient: 'bottom',
    title: {
      visible: true,
      text: xLabel
    }
  }];
  const fields = type === 'bar' ? {
    xField: 'y',
    yField: 'x',
    direction: 'horizontal'
  } : type === 'pie' ? {
    categoryField: 'x',
    valueField: 'y',
    innerRadius: 0.55,
    legends: {
      visible: true
    }
  } : {
    xField: 'x',
    yField: 'y'
  };
  const series = block.series_key ? {
    seriesField: 'series',
    legends: {
      visible: true
    }
  } : {};
  return {
    tag: 'chart',
    aspect_ratio: '4:3',
    preview: true,
    chart_spec: {
      type,
      data: {
        values
      },
      title: {
        visible: true,
        text: block.title
      },
      ...fields,
      ...series,
      ...(axes ? {
        axes
      } : {})
    }
  };
}
let activePlots = 0;
export function pythonImage(spec, {
  python = rendererPython(),
  font,
  timeout = 12000
} = {}) {
  if (activePlots >= 2) return Promise.reject(Error('PLOT_BUSY'));
  if (Buffer.byteLength(JSON.stringify(spec)) > 64000) return Promise.reject(Error('PLOT_INPUT_TOO_LARGE'));
  activePlots++;
  return new Promise((resolve, reject) => {
    const proc = spawn(python, ['-I', imageScript], {
      env: {
        PATH: '/usr/bin:/bin',
        LANG: 'en_US.UTF-8',
        ...(font ? {
          DSH_PRESENTATION_FONT: font
        } : {})
      },
      stdio: ['pipe', 'pipe', 'pipe']
    });
    const stdout = [];
    let bytes = 0,
      error = '';
    const timer = setTimeout(() => proc.kill('SIGKILL'), timeout);
    proc.stdout.on('data', chunk => {
      bytes += chunk.length;
      if (bytes > 2_000_000) proc.kill('SIGKILL');else stdout.push(chunk);
    });
    proc.stderr.on('data', chunk => {
      if (error.length < 500) error += chunk.toString();
    });
    proc.stdin.on('error', () => {});
    proc.on('error', reject);
    proc.on('close', code => {
      clearTimeout(timer);
      const png = Buffer.concat(stdout);
      if (code || bytes > 2_000_000 || png.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') reject(Error(/FONT_GLYPH_MISSING/u.test(error) ? 'FONT_GLYPH_MISSING' : 'PLOT_FAILED'));else resolve(png);
    });
    proc.stdin.end(JSON.stringify(spec));
  }).finally(() => activePlots--);
}
async function uploadedImage(spec, title, resources) {
  if (!resources?.uploadImage) throw Error('UPLOAD_UNAVAILABLE');
  const png = await (resources.plot ?? pythonImage)(spec, resources);
  if (!Buffer.isBuffer(png) || png.length > 2_000_000 || png.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') throw Error('INVALID_PNG');
  const key = await resources.uploadImage(png, 'analysis.png', 'image/png', AbortSignal.timeout(9000));
  if (typeof key !== 'string' || !imageKey.test(key)) throw Error('INVALID_IMAGE_KEY');
  return {
    tag: 'img',
    img_key: key,
    alt: plain(title),
    scale_type: 'fit_horizontal',
    preview: true
  };
}
async function elementsFor(block, report, plan, resources, diagnostics) {
  switch (block.kind) {
    case 'metric':
      return [metricElement(block)];
    case 'table':
      return tableElements(block, plan.rendering_preferences);
    case 'chart':
      {
        try {
          const {
            points,
            xLabel,
            yLabel
          } = chartData(report, block);
          if (resources?.nativeCharts !== false && plan.rendering_preferences.visualization[block.id] !== 'python') return [vchart(block, points, xLabel, yLabel)];
          if (block.series_key) throw Error('STATIC_SERIES_UNAVAILABLE');
          return [await uploadedImage({
            ...block,
            points,
            xLabel,
            yLabel
          }, block.title, resources)];
        } catch (error) {
          diagnostics.push({
            block_id: block.id,
            code: error.message === 'FONT_GLYPH_MISSING' ? 'FONT_GLYPH_MISSING' : 'CHART_DEGRADED'
          });
          const title = report.blocks[block.table_id]?.title;
          return [div(title ? `图表未能展示。精确数据参见「${title}」。` : '图表未能展示。')];
        }
      }
    case 'graph':
      {
        const nodes = graphNodes(report, block),
          edges = graphEdges(report, block);
        const names = new Map(nodes.map(node => [node.id, node.label]));
        const fall = edges.map(e => `${names.get(e.source)} ${e.direction === 'undirected' ? '—' : '→'} ${names.get(e.target)} · ${e.label}${e.cardinality ? `（${e.cardinality}）` : ''}`);
        if (edges.length <= 2) return [div(joined(block.title, ...fall))];
        try {
          return [await uploadedImage({
            type: block.graph_type,
            title: block.title,
            nodes,
            edges
          }, block.title, resources), panel('查看业务关系', [div(fall.join('\n'))])];
        } catch (error) {
          diagnostics.push({
            block_id: block.id,
            code: error.message === 'FONT_GLYPH_MISSING' ? 'FONT_GLYPH_MISSING' : 'GRAPH_DEGRADED'
          });
          return [div(joined(block.title, ...fall))];
        }
      }
    case 'entity':
      return [div(joined(block.title, block.role, block.text, block.attributes.join('、')))];
    case 'evidence':
      {
        if (!block.content) return [];
        const title = joined(`${block.title} · ${block.status_label}`, block.source);
        if (block.type === 'sql_query' && !block.content.includes('```')) {
          return [div(title), {
            tag: 'markdown',
            content: ['```sql', block.content, '```'].join('\n')
          }];
        }
        return [div(joined(title, block.content))];
      }
    case 'finding':
      {
        const label = {
          fact: '统计事实',
          observation: '数据观察',
          interpretation: '解释',
          hypothesis: '待验证假设',
          verified_cause: '已验证原因'
        }[block.assertion];
        return [div(joined(`${block.title} · ${label}`, block.text))];
      }
    case 'exploration_note':
      return [div(joined(block.title, block.text))];
    case 'answer':
    case 'limitation':
    case 'follow_up':
      return [div(joined(block.kind === 'answer' ? block.title : '', block.text))];
    default:
      throw Error('UNKNOWN_BLOCK');
  }
}
export const wireBytes = card => Buffer.byteLength(JSON.stringify({
  msg_type: 'interactive',
  content: JSON.stringify(card)
}));
function validatePlan(report, plan) {
  if (!report?.blocks || !plan || report.report_id !== plan.report_id || plan.revision !== report.metadata?.revision || plan.card_schema_version !== '2.0' || plan.channel !== 'feishu' || !Array.isArray(plan.cards) || !plan.cards.length) throw Error('INVALID_PRESENTATION_PLAN');
  const limits = {
    max_columns: [2, 10],
    max_rows: [1, 30],
    max_components: [1, 60],
    max_pages: [1, 20],
    max_wire_bytes: [3000, 27000]
  };
  const prefs = plan.rendering_preferences;
  if (!prefs?.visualization || Object.entries(limits).some(([key, [min, max]]) => !Number.isInteger(prefs[key]) || prefs[key] < min || prefs[key] > max)) throw Error('INVALID_RENDER_LIMITS');
  const ids = new Set();
  for (const card of plan.cards) {
    if (typeof card?.card_id !== 'string' || ids.has(card.card_id) || typeof card.title !== 'string' || !Array.isArray(card.block_refs) || card.block_refs.some(id => typeof id !== 'string' || !Object.hasOwn(report.blocks, id))) throw Error('INVALID_CARD_PLAN');
    ids.add(card.card_id);
  }
}
export async function renderCards(bundle, resources = {}) {
  const {
    report,
    plan
  } = bundle;
  validatePlan(report, plan);
  const p = plan.rendering_preferences;
  const out = [],
    diagnostics = [];
  const clippedNotice = div('消息达到展示容量，部分内容未在卡片中展示。');
  const restricted = report.evidence.some(b => b.content && ['sql_query', 'physical_mapping', 'data_source'].includes(b.type));
  for (const card of plan.cards) {
    const title = titleFor(card);
    const make = elements => ({
      schema: '2.0',
      config: {
        update_multi: true,
        width_mode: 'fill',
        ...(restricted ? {
          enable_forward: false
        } : {})
      },
      ...(title ? {
        header: header(title, report.completion_status)
      } : {}),
      body: {
        direction: 'vertical',
        vertical_spacing: '8px',
        elements
      }
    });
    let elements = [];
    let overflow = false;
    const push = node => {
      if (out.length >= p.max_pages) {
        overflow = true;
        return;
      }
      const reserve = out.length === 0 && p.max_components > 1 ? [clippedNotice] : [];
      if (elements.length && (elements.length + 1 + reserve.length > p.max_components || wireBytes(make([...reserve, ...elements, node])) > p.max_wire_bytes)) {
        out.push(make(elements));
        elements = [];
        if (out.length >= p.max_pages) {
          overflow = true;
          return;
        }
      }
      if (wireBytes(make(out.length === 0 ? [...reserve, node] : [node])) > p.max_wire_bytes) {
        overflow = true;
        diagnostics.push({
          code: 'COMPONENT_TOO_LARGE',
          type: node.tag
        });
        return;
      }
      elements.push(node);
    };
    let scope = !out.length ? [...report.metadata.scopes, ...report.metadata.periods].join(' · ') : '';
    const showScope = () => {
      if (scope) push(div(scope));
      scope = '';
    };
    const folded = [];
    const receipts = new Map();
    for (let index = 0; index < card.block_refs.length; index++) {
      const id = card.block_refs[index];
      const block = report.blocks[id];
      if (!block) throw Error('UNRESOLVED_BLOCK');
      if (block.kind === 'evidence' && block.type === 'execution_record') throw Error('INTERNAL_EVIDENCE_IN_PLAN');
      if (index === 0 && block.kind !== 'answer') showScope();
      if (block.kind === 'evidence' && block.type === 'gateway_receipt') {
        const group = receipts.get(block.title) ?? [];
        group.push(joined(block.status_label, block.content).replace('\n', ' · '));
        receipts.set(block.title, group);
        continue;
      }
      const next = report.blocks[card.block_refs[index + 1]];
      if (card.layout === 'adaptive' && compactMetric(block) && compactMetric(next)) {
        push({
          tag: 'column_set',
          flex_mode: 'stretch',
          columns: [block, next].map(metric => ({
            tag: 'column',
            elements: [metricElement(metric)]
          }))
        });
        index++;
        continue;
      }
      const nodes = await elementsFor(block, report, plan, resources, diagnostics);
      if (block.kind === 'evidence' && block.visibility !== 'inline') {
        for (const node of nodes) folded.push(node);
        continue;
      }
      nodes.forEach(push);
      if (index === 0) showScope();
    }
    showScope();
    for (const [operation, lines] of receipts) folded.push(div(joined(operation, ...lines)));
    let panels = [];
    let parts = [];
    for (const block of folded) {
      if (parts.length && wireBytes(make([panel('展开分析依据', [...parts, block])])) > Math.floor(p.max_wire_bytes * 0.8)) {
        panels.push(parts);
        parts = [];
      }
      parts.push(block);
    }
    if (parts.length) panels.push(parts);
    panels.forEach((part, index) => push(panel(panels.length === 1 ? '展开分析依据' : `展开分析依据 ${index + 1}`, part)));
    if (!elements.length && !out.length) elements.push(div('当前没有可展示的已确认结果。'));
    if (elements.length && out.length < p.max_pages) out.push(make(elements));
    if (overflow) diagnostics.push({
      code: 'CARD_CONTENT_CLIPPED'
    });
    if (out.length >= p.max_pages) {
      if (card !== plan.cards.at(-1)) diagnostics.push({
        code: 'CARD_CONTENT_CLIPPED'
      });
      break;
    }
    function titleFor(item) {
      return item.title && clip(item.title, 80);
    }
  }
  if (diagnostics.some(event => event.code === 'CARD_CONTENT_CLIPPED')) out[0]?.body.elements.unshift(clippedNotice);
  if (!out.length || out.some(card => wireBytes(card) > p.max_wire_bytes || card.body.elements.length > p.max_components)) throw Error('INVALID_CARD_BUDGET');
  return {
    cards: out,
    diagnostics
  };
}
