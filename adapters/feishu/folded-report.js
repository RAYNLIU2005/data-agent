import { deliveryExpired } from '../../packages/authorization/delivery-window.js';
import analyst from '#analyst';
import { h } from '@deepseek-ai/satori-element';
import { isGroupChat } from './topics.js';
const text = n => n.type === 'text' ? String(n.attrs.content) : n.children.map(text).join('');
// Reuse the shared renderer for every image, table, code block, header and footer.
const flatten = nodes => nodes.flatMap(n => n.type === 'details' ? flatten(n.children.filter(c => c.type !== 'summary')) : [n]);
export async function folded(publish, ctx, a, io, bot, parts) {
  const ref = a.trigger?.chat;
  if (!isGroupChat(ref?.ref) || ref.bot !== bot || ref.key !== io.chat) return;
  const adapter = ctx.im.bot(io.chat);
  if (adapter?.id !== bot) return;
  let header,
    footer,
    images = 0;
  const items = [];
  for (const [i, part] of parts.entries()) {
    let page;
    const receipt = await publish(ctx, {
      ...a,
      segments: [{
        kind: 'text',
        text: part
      }]
    }, {
      chat: io.chat,
      send: async p => {
        page = p;
        return {
          status: 'prepared'
        };
      }
    }, bot);
    if (!page || receipt.compact || receipt.status !== 'prepared') return;
    images += receipt.images ?? 0;
    const nodes = page.children,
      hr = nodes.findLastIndex(n => n.type === 'hr');
    if (nodes[1]?.type !== 'title' || hr < 2) return;
    header = nodes.slice(0, 2);
    footer = nodes.slice(hr);
    const body = flatten(nodes.slice(2, hr));
    const title = /^h[1-6]$/.test(body[0]?.type) ? text(body.shift()) : '';
    // Keep the opening conclusion visible, even when the model started with a heading.
    if (!i) {
      if (title) items.push(h('p', h('b', title)));
      let n = 0;
      while (body.length && n < 3 && ['p', 'table'].includes(body[0].type)) {
        items.push(body.shift());
        n++;
      }
      if (!n && !items.length && body.length) items.push(body.shift());
    }
    if (body.length) items.push(h('details', h('summary', title || (!i ? '结论明细' : `分析明细 ${i}`)), ...body));
  }
  if (!items.some(n => n.type === 'details')) return;
  const card = xs => h('message', ...header, ...xs, ...footer);
  const fits = async xs => {
    try {
      const r = await adapter.render({
          chat: ref.ref
        }, card(xs)),
        w = r.payloads?.[0];
      if (r.mode !== 'card' || r.payloads.length !== 1 || w?.msg_type !== 'interactive') return false;
      const els = w.content?.body?.elements ?? [];
      return els.filter(x => x.tag === 'collapsible_panel' && x.expanded === false).length === xs.filter(x => x.type === 'details').length && Buffer.byteLength(JSON.stringify({
        msg_type: w.msg_type,
        content: JSON.stringify(w.content)
      })) <= 28500;
    } catch {
      return false;
    }
  };
  const pages = [];
  if (await fits(items)) pages.push(items);else {
    let group = [];
    for (const el of items) {
      if (group.length && !(await fits([...group, el]))) {
        pages.push(group);
        group = [];
      }
      group.push(el);
    }
    if (group.length) pages.push(group);
    for (const pg of pages) if (!(await fits(pg))) return;
  }
  let confirmed = 0;
  for (const pg of pages) {
    let r;
    try {
      if (deliveryExpired(a)) return {status:confirmed?'partial':'expired',confirmed,pages:pages.length,images:0};
      r = await io.send(card(pg));
    } catch {
      r = {
        status: 'uncertain'
      };
    }
    if (r?.status !== 'confirmed') {
      // A definitive rejection before any message was published permits the legacy safe layout.
      if (!confirmed && r?.status === 'failed') return;
      return {
        status: confirmed ? 'partial' : r?.status ?? 'uncertain',
        pages: pages.length,
        confirmed,
        images,
        layout: 'folded'
      };
    }
    confirmed++;
  }
  return {
    status: 'confirmed',
    ...(analyst.requestKpis ? {
      card: true
    } : {}),
    pages: pages.length,
    confirmed,
    images,
    layout: 'folded'
  };
}
