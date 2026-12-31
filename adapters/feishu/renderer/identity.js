import analyst from '#analyst';
import { appId } from '../../dsh/profile.js';
import { sanitizedLabel } from '../../../packages/presentation/sanitize-label.js';

// Resolve the exact destination application and fall back to the bound bot's configured name.
export function displayName(ctx, botId) {
  let label;
  try {
    label = ctx.imConnector.list().find(connection => connection.platform === 'lark' && (connection.satoriId === botId || `lark:${connection.appId}` === botId))?.label;
  } catch {/* The report can still render when connector metadata is unavailable. */}
  return sanitizedLabel(label) || (botId === `lark:${appId}` ? analyst.label : '飞书智能体');
}
