import { sanitizedLabel } from './sanitize-label.js';
// Only resolve the exact destination bot from the host connector.
export function displayName(ctx,botId){
  const label=ctx.imConnector.list().find(b=>b.platform==='lark'&&b.satoriId===botId)?.label;
  return sanitizedLabel(label)||'飞书智能体';
}
