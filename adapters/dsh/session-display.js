import analyst from '#analyst';
import { feishuSessionTitle } from '../feishu/session-title.js';

export function mountSessionDisplay(ctx, cwd, mark) {
  let creating;
  async function workspace(registry) {
    creating ??= (async () => {
      const title = analyst.label;
      const record = await registry.create(cwd, title);
      if (record.title !== title) await record.setTitle(title);
      return record;
    })().finally(() => { creating = undefined; });
    return creating;
  }

  async function attach(session) {
    const registry = ctx.get?.('workspaceRegistry');
    if (!registry) return;
    try {
      const target = await workspace(registry);
      if (session && !target.accounts(session.id)) {
        if (registry.list().some(other => other.accounts(session.id))) {
          mark('session-workspace', {status: 'already-placed'});
          return;
        }
        await target.attachSession(session.id);
      }
      mark('session-workspace', {status: session ? 'attached' : 'ready'});
    } catch {
      mark('session-workspace', {status: 'unavailable'});
    }
  }

  const unnamed = session => {
    const titles = ctx.get?.('sessionTitle');
    return Boolean(titles && !titles.get(session));
  };

  async function name(session, event, request, summary, signal, scheduled=false) {
    try {
      if (!unnamed(session)) return;
      const result = await feishuSessionTitle(event, request, summary, signal, scheduled);
      const titles = ctx.get?.('sessionTitle');
      if (!titles || titles.get(session)) return;
      titles.rename(session, result.title);
      mark('session-title', {scope: request.scope, status: result.resolved ? 'named' : 'fallback'});
    } catch {
      mark('session-title', {scope: request.scope, status: 'unavailable'});
    }
  }

  void attach();
  return {attach, unnamed, name};
}
