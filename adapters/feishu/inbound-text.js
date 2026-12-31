// Called only after bot, tenant, sender, freshness, chat and group-mention admission.
export function inboundText(wire) {
  let body;
  try {
    body = JSON.parse(wire.content);
  } catch {
    return;
  }
  if (wire.message_type === 'text') return typeof body?.text === 'string' ? body.text : undefined;
  if (wire.message_type !== 'post' || !body || typeof body !== 'object') return;
  const post = [body, body.zh_cn, body.en_us, ...Object.values(body)].find(p => Array.isArray(p?.content));
  if (!post) return;
  const lines = typeof post.title === 'string' && post.title.trim() ? [post.title] : [];
  for (const row of post.content) {
    if (!Array.isArray(row)) continue;
    let line = '';
    for (const n of row) {
      if (!n || typeof n !== 'object') continue;
      if (['text', 'md', 'a', 'code_block'].includes(n.tag) && typeof n.text === 'string') line += n.text;else if (n.tag === 'br') line += '\n';else if (n.tag === 'at') line += ' ';
    }
    lines.push(line);
  }
  return lines.join('\n');
}
