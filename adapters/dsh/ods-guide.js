import analyst from '#analyst';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
export const inject = ['skills', 'im'];
const cwd = join(homedir(), '.local', 'state', analyst.state, 'empty-workspace');
const path = join(cwd, '.dsh', 'skills', 'ods-postgres', 'SKILL.md');
export function apply(ctx) {
  const raw = readFileSync(path, 'utf8');
  if (createHash('sha256').update(raw).digest('hex') !== analyst.odsDigest) throw Error('unexpected ODS guide');
  const content = raw.split('\n---\n')[1],
    provider = analyst.odsProvider,
    entry = {
      name: 'ods-postgres',
      description: raw.match(/^description: (.*)$/m)[1],
      path,
      provider,
      source: 'project-dsh',
      invocation: {
        modelInvocable: true,
        userInvocable: true
      },
      rank: 100,
      locator: 'local-guide'
    };
  ctx.skills.registerProvider(() => ({
    name: provider,
    list: async o => o.cwd === cwd ? [entry] : [],
    get: async (c, o) => c.name === entry.name && o.cwd === cwd ? {
      ...entry,
      content
    } : undefined
  }));
  ctx.on('agent/pre-step', async ({
    agent
  }, next) => {
    const step = await next();
    if (step.kind !== 'enter' || ctx.im.sessions.of(agent.session.id)?.owner !== analyst.owner) return step;
    return {
      ...step,
      messages: step.messages.map(m => m.source?.kind === 'im' && m.source?.form === 'relay' && /ods|数据库|数仓|查表|流量|分析|报表|广告|销售|查询|提交数量|订单|指标|统计|趋势|同比|环比/i.test(m.content?.[0]?.text ?? '') && !m.content?.some(b => b.type === 'text' && b.text.startsWith('【已部署的 ODS 只读查询指南】')) ? {
        ...m,
        content: [...m.content, {
          type: 'text',
          text: '【已部署的 ODS 只读查询指南】\n' + content
        }]
      } : m)
    };
  }, {
    global: true,
    prepend: true
  });
}
