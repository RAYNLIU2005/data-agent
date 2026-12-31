// Only this renderer constructs elements. User/model text is never parsed as Satori or card JSON.
import { fromMarkdown } from 'mdast-util-from-markdown';
import { gfm } from 'micromark-extension-gfm';
import { gfmFromMarkdown } from 'mdast-util-gfm';
import { h } from '@deepseek-ai/satori-element';
import { stripVTControlCharacters } from 'node:util';
const options = {
  extensions: [gfm()],
  mdastExtensions: [gfmFromMarkdown()]
};
const bytes = s => Buffer.byteLength(s, 'utf8');
const p = (...s) => h('p', ...s);
const kids = n => n.children ?? [];
const safeUrl = s => {
  try {
    const u = new URL(s);
    return ['https:', 'http:'].includes(u.protocol) && !u.username && !u.password;
  } catch {
    return false;
  }
};
const graphemes = new Intl.Segmenter('zh', {
  granularity: 'grapheme'
});
function clean(s) {
  return stripVTControlCharacters(s).replace(/\r\n?/g, '\n').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\uFEFF]/g, '').toWellFormed().replaceAll('\uFFFD', '〔字符缺失〕');
}
function html(s) {
  return s.replace(/<!--[\s\S]*?(?:-->|$)/g, '').replace(/<br\s*\/?\s*>/gi, '\n').replace(/<\/?(?:at|strong|b|em|i|p|div|span|font|u|del|s|a|img|code|pre|details|summary)\b[^>]*>/gi, '');
}
function text(n) {
  if (n.type === 'html') return html(n.value);
  if (n.type === 'break') return '\n';
  return n.value ?? n.alt ?? kids(n).map(text).join('');
}
function inline(n, defs) {
  const sub = () => kids(n).flatMap(x => inline(x, defs));
  switch (n.type) {
    case 'text':
      {
        const raw = defs.source.slice(n.position?.start.offset, n.position?.end.offset);
        // Repair a stranded emphasis opener on a prose line. Leave escaped punctuation, math and code alone.
        return [raw === n.value ? n.value.replace(/(^|[：:]\s*)(?:\*\*|__)(?=\p{L})/gmu, '$1') : n.value];
      }
    case 'break':
      return [h('br')];
    case 'inlineCode':
      return [h('code', n.value)];
    case 'image':
    case 'imageReference':
      return [n.alt ? `图片：${n.alt}` : '图片'];
    case 'link':
    case 'linkReference':
      {
        const url = n.url ?? defs.get(n.identifier);
        return safeUrl(url) ? [h('a', {
          href: url
        }, ...sub())] : sub();
      }
    case 'strong':
      return [h('b', ...sub())];
    case 'emphasis':
      return [h('i', ...sub())];
    case 'delete':
      return ['（已划去：', ...sub(), '）'];
    default:
      return [text(n)];
  }
}
function blocks(n, defs) {
  const inlines = x => kids(x).flatMap(c => inline(c, defs));
  const recur = x => blocks(x, defs);
  switch (n.type) {
    case 'paragraph':
      return [p(...inlines(n))];
    case 'heading':
      return [h('h' + n.depth, text(n))];
    case 'thematicBreak':
    case 'definition':
      return [];
    case 'code':
      return /^dsh-chart$/i.test(n.lang ?? '') ? [p('图表未能随本次消息展示。')] : [h('pre', n.value)];
    case 'blockquote':
      return [h('blockquote', ...kids(n).flatMap(recur))];
    case 'list':
      return kids(n).flatMap((item, i) => {
        const [first, ...rest] = kids(item).flatMap(recur);
        const prefix = item.checked == null ? n.ordered ? `${(n.start ?? 1) + i}、` : '• ' : item.checked ? '☑ ' : '☐ ';
        return first?.type === 'p' ? [p(prefix, ...first.children), ...rest] : [p(prefix), ...(first ? [first] : []), ...rest];
      });
    case 'table':
      return [h('table', ...kids(n).map((row, i) => h('tr', ...kids(row).map((cell, j) => h(i ? 'td' : 'th', n.align?.[j] ? {
        align: n.align[j]
      } : {}, ...inlines(cell))))))];
    default:
      {
        const s = text(n);
        return s.trim() ? [p(s)] : [];
      }
  }
}
function literal(el) {
  if (el.type === 'text') return el.attrs.content;
  if (el.type === 'br') return '\n';
  const s = el.children.map(literal).join(el.type === 'table' ? '\n' : el.type === 'tr' ? ' | ' : '');
  return el.type === 'a' && s !== el.attrs.href ? `${s}（${el.attrs.href}）` : s;
}
function chunks(s, budget) {
  const result = [];
  let buf = '',
    size = 0;
  for (const {
    segment
  } of graphemes.segment(s)) {
    // Only a pathological single grapheme can exceed an entire page.
    for (const unit of bytes(segment) > budget ? segment : [segment]) {
      const cost = bytes(unit);
      if (buf && size + cost > budget) {
        result.push(buf);
        buf = '';
        size = 0;
      }
      buf += unit;
      size += cost;
    }
  }
  if (buf) result.push(buf);
  return result;
}
export function pagesFor(source, status = 'done') {
  let nodes;
  try {
    let input = clean(source);
    let ast = fromMarkdown(input, options);
    if (ast.children.length === 1 && ast.children[0].type === 'code' && /^(?:md|markdown)$/i.test(ast.children[0].lang ?? '')) {
      input = ast.children[0].value;
      ast = fromMarkdown(input, options);
    }
    const defs = new Map();
    defs.source = input;
    for (const n of ast.children) if (n.type === 'definition' && !defs.has(n.identifier)) defs.set(n.identifier, n.url);
    nodes = ast.children.flatMap(n => blocks(n, defs)).filter(n => literal(n).trim());
  } catch {
    nodes = [p('答复无法排版，请重发问题。')];
  }
  if (!nodes.length) nodes = [p('本次没有可展示的答复正文。')];
  const groups = [];
  let page = [],
    size = 0;
  for (const n of nodes) {
    const items = bytes(n.toString()) > 3200 ? chunks(literal(n), 950).map(s => n.type === 'pre' ? h('pre', s) : p(s)) : [n];
    for (const item of items) {
      const cost = bytes(item.toString()) + 64;
      if (page.length && (size + cost > 3500 || page.length >= 35)) {
        groups.push(page);
        page = [];
        size = 0;
      }
      page.push(item);
      size += cost;
    }
  }
  groups.push(page);
  const title = status === 'done' ? '分析答复' : status === 'blocked' ? '本轮未执行' : status === 'cancelled' ? '处理已取消' : '分析未完成';
  return groups.map((items, i) => h('message', h('meta', {
    name: 'prefer-expressive-mode',
    value: 'true'
  }), h('title', {
    theme: status === 'done' ? 'info' : 'warning',
    ...(groups.length > 1 ? {
      subtitle: `第 ${i + 1} / ${groups.length} 页`
    } : {})
  }, title), ...items));
}
export function finalText(activity) {
  if (activity.stopKind === 'blocked') return '桌面端已收到消息，但本轮在生成回复前被本地策略阻止。请联系管理员检查会话配置。';
  if (activity.status === 'cancelled') return '本次处理已取消，没有可确认的最终结果。';
  if (activity.status !== 'done') return '本次未能完成分析。请重发问题后再试。';
  const s = activity.segments ?? [];
  const last = s.findLastIndex(x => x.kind === 'tool');
  return s.slice(last + 1).filter(x => x.kind === 'text').map(x => x.text).join('').trim() || '桌面端已收到消息，但模型没有返回可展示的正文。请稍后再试。';
}
export async function publish(activity, io) {
  const pages = pagesFor(finalText(activity), activity.stopKind === 'blocked' ? 'blocked' : activity.status);
  let confirmed = 0;
  for (const page of pages) {
    let r;
    try {
      r = await io.send(page);
    } catch {
      return {
        status: 'uncertain',
        confirmed,
        pages: pages.length
      };
    }
    if (r?.status !== 'confirmed') return {
      status: r?.status ?? 'uncertain',
      confirmed,
      pages: pages.length
    };
    confirmed++;
  }
  return {
    status: 'confirmed',
    confirmed,
    pages: pages.length
  };
}
// Parse once; untrusted HTML/links use the same literal-safe policy as ordinary answers.
export function reportBlocks(source) {
  let input = clean(source),
    ast = fromMarkdown(input, options);
  if (ast.children.length === 1 && ast.children[0].type === 'code' && /^(md|markdown)$/i.test(ast.children[0].lang ?? '')) {
    input = ast.children[0].value;
    ast = fromMarkdown(input, options);
  }
  const defs = new Map();
  defs.source = input;
  for (const n of ast.children) if (n.type === 'definition' && !defs.has(n.identifier)) defs.set(n.identifier, n.url);
  return ast.children.flatMap(n => {
    if (n.type === 'code' && /^dsh-chart$/i.test(n.lang ?? '')) return n.lang === 'dsh-chart' ? [{
      kind: 'chart',
      value: n.value
    }] : [{
      kind: 'paragraph',
      nodes: [p('图表未能随本次消息展示。')]
    }];
    if (n.type === 'code') {
      const lang = /^[a-z0-9+#.-]{1,20}$/i.test(n.lang ?? '') ? n.lang : 'text';
      return [{
        kind: 'code',
        lang,
        nodes: [h('pre', {
          lang
        }, n.value)]
      }];
    }
    const nodes = blocks(n, defs).filter(x => literal(x).trim());
    return nodes.length ? [{
      kind: n.type,
      nodes
    }] : [];
  });
}
