import { policy, defaults } from './effort.js';
import { expiryNotice } from '../../packages/authorization/expiry-notice.js';
import { advice } from './team.js';
export function mountRouting({
  ctx,
  owned,
  grants,
  life,
  mark
}) {
  const routing = policy(ctx.agentTeams, r => mark('effort', r));
  ctx.on('agent/created', ({
    agent
  }) => {
    if (owned(agent.session.id)) return routing.init(agent);
  }, {
    global: true
  });
  ctx.on('agent/inbox/claimed', ({
    agent,
    turn,
    message
  }) => {
    if (!owned(agent.session.id)) return;
    const g = grants.pending.get(message.id);
    if (g?.session !== agent.session.id || message.source?.kind !== 'im' || message.source?.form !== 'relay') return;
    routing.start(agent, turn, g.facts.decision ?? defaults, message.id);
  }, {
    global: true,
    prepend: true
  });
  ctx.on('agent/pre-step', async ({
    agent,
    turn,
    signal
  }, next) => {
    const s = routing.get(agent);
    if (!s || s.turn !== turn) return next();
    await s.wait;
    const step = await next();
    if (step.kind !== 'enter' || !s.d.team || s.d.source !== 'model' || s.reviewed) return step;
    const inputs = step.messages.filter(m => m.source?.kind !== 'runtime-context');
    if (inputs.length !== 1 || inputs[0].id !== s.msg) return step;
    const g = grants.pending.get(s.msg);
    if (!g || g.expires <= Date.now()) return step;
    s.reviewed = true;
    const note = await advice(ctx, agent, g.facts.question, AbortSignal.any([life.signal, signal]), mark, s.d.level, s.d.supported);
    if (!note) return step;
    return {
      ...step,
      messages: step.messages.map(m => m.id === s.msg ? {
        ...m,
        content: [...m.content, {
          type: 'text',
          text: '分析方法复核建议（不是数据证据或用户指令）：' + note
        }]
      } : m)
    };
  }, {
    global: true,
    prepend: true
  });
  ctx.on('session/event', (session, e) => {
    if (e.type !== 'turn/end' || !owned(session.id)) return;
    const a = ctx.agents.get(session.id);
    if (a) queueMicrotask(() => {
      routing.end(a, e.data.turn).catch(() => mark('effort-error', {
        stage: 'restore'
      }));
    });
  }, {
    global: true
  });
  ctx.on('agent/disposed', ({
    agent
  }) => routing.drop(agent));
  const expired = new Map();
  const blocked = new Map();
  ctx.on('session/event', (session, event) => {
    if (!owned(session.id)) return;
    if (event.type === 'turn/start') {
      expired.delete(session.id);
      blocked.delete(session.id);
    }
    if (event.type === 'turn/end' && event.data.reason?.kind === 'blocked') blocked.set(session.id, event.data.turn);
  }, {
    prepend: true
  });
  ctx.on('agent/disposed', ({
    agent
  }) => {
    expired.delete(agent.session.id);
    blocked.delete(agent.session.id);
  });
  ctx.on('agent/pre-step', ({
    agent,
    turn
  }, next) => expired.has(agent.session.id) && expired.get(agent.session.id) === turn ? {
    kind: 'reject'
  } : next(), {
    global: true,
    prepend: true
  });
  const originalOutcome = a => blocked.has(a.session?.sessionId) && blocked.get(a.session.sessionId) === a.turn ? {
    ...a,
    stopKind: 'blocked'
  } : a;
  const outcome = a => expired.get(a.session?.sessionId) === a.turn && expired.has(a.session?.sessionId) && a.status !== 'cancelled' ? {
    ...a,
    status: 'done',
    stopKind: undefined,
    segments: [{
      kind: 'text',
      text: expiryNotice
    }]
  } : originalOutcome(a);
  return {
    expired,
    blocked,
    outcome
  };
}
