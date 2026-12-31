import analyst from '#analyst';
import { isGroupChat } from './topics.js';
export function visibleReportText(activity) {
  const segments = activity.segments ?? [];
  return segments.slice(segments.findLastIndex(segment => segment.kind === 'tool') + 1).filter(segment => segment.kind === 'text').map(segment => segment.text).join('');
}

// Split only visible final answer segments, outside fences; still use the shared card template.
export function sections(s) {
  const out = [];
  let lines = [],
    fence = '',
    hasTable = false,
    inTable = false;
  const flush = () => {
    if (lines.join('\n').trim()) out.push(lines.join('\n').trim());
    lines = [];
    hasTable = false;
    inTable = false;
  };
  for (const line of s.split('\n')) {
    const f = line.match(/^\s*(`{3,}|~{3,})/);
    if (!fence) {
      const table = /^\s*\|/.test(line);
      if (/^#{1,4}\s/.test(line) && lines.join('\n').length >= 100 || table && !inTable && hasTable) flush();
      if (table) hasTable = true;
      inTable = table;
    }
    lines.push(line);
    if (f) {
      if (!fence) fence = f[1];else if (f[1][0] === fence[0] && f[1].length >= fence.length) fence = '';
    }
  }
  flush();
  return out;
}
export async function deliverReport(publish, ctx, a, io, bot) {
  if (a.trigger?.chat?.ref?.type === 'direct') return publish(ctx, a, io, bot);
  const visible = visibleReportText(a);
  const parts = a.status === 'done' && a.stopKind !== 'blocked' && visible ? sections(visible) : [];
  const split = parts.length > 1 && (visible.length > 2500 || (visible.match(/^\s*\|[^\n]*\n\s*\|?\s*:?-{3}/gm) || []).length > 1);
  if (parts.length && isGroupChat(a.trigger?.chat?.ref) && (parts.length > 1 || visible.length > 900)) {
    const {
      folded
    } = await import('./folded-report.js');
    let sent;
    try {
      sent = await folded(publish, ctx, a, io, bot, parts);
    } catch {/* only preflight may throw; delivery outcomes are handled within folded */}
    if (sent) return sent;
  }
  if (!split) return publish(ctx, a, io, bot);
  let confirmed = 0,
    images = 0,
    last,
    card = true;
  for (const [i, text] of parts.entries()) {
    last = await publish(ctx, {
      ...a,
      segments: [{
        kind: 'text',
        text: `报告 ${i + 1}/${parts.length}\n\n${text}`
      }]
    }, io, bot);
    images += last.images ?? 0;
    card &&= last.card === true;
    if (last.status !== 'confirmed') return {
      ...last,
      status: confirmed ? 'partial' : last.status,
      failedPage: i + 1,
      confirmed,
      pages: parts.length,
      images
    };
    confirmed++;
  }
  return {
    ...last,
    ...(analyst.requestKpis ? {
      card
    } : {}),
    confirmed,
    pages: parts.length,
    images
  };
}
