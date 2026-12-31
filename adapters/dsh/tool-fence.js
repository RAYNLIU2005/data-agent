import analyst from '#analyst';
import { definitions } from '../mcp/agent-tool.js';
import { scopedView } from './scoped-view.js';
export function installFence(ctx, owned, mark, extra = []) {
  const installed = new WeakMap();
  const install = agent => {
    if (!owned(agent.session.id) || installed.has(agent)) return;
    const reg = agent.ctx.tools,
      defs = [...definitions(), ...extra].filter(d=>agent.session.id.startsWith('im-') ||
        !['export_csv','export_analysis_csv'].includes(d.name));
    // Names only, never skill contents, arguments, or tool results.
    const before = reg.getAll(agent).map(d => d.name).filter(n => !defs.some(d => d.name === n));
    try {
      const dispose = ctx.effect(function* () {
        yield reg.restrict({
          allow: []
        });
        for (const def of defs) yield reg.register(def);
        yield reg.setHosts(scopedView(agent, defs));
        yield () => installed.delete(agent);
      });
      installed.set(agent, {
        view: () => defs,
        dispose
      });
    } catch (error) {
      if (defs.some(def => error?.message === `tool "${def.name}" is already registered in this scope`)) {
        throw Object.assign(new Error(analyst.id + ' session has tool registrations from before the reload', {
          cause: error
        }), {
          code: analyst.fence + '_TOOL_SCOPE_STALE'
        });
      }
      throw error;
    }
    mark('tool-view', {
      status: 'installed',
      allowed: defs.map(d => d.name),
      excluded: before
    });
  };
  ctx.tools.guard(exec => {
    if (exec.agent && owned(exec.agent.session.id) && !installed.get(exec.agent)?.view().some(d => d.name === exec.name && d === exec.definition)) return 'Only pinned Feishu tools may run.';
  });
  ctx.on('agent/disposed', ({
    agent
  }) => installed.get(agent)?.dispose(), {
    global: true
  });
  ctx.on('agent/created', ({
    agent
  }) => install(agent), {
    global: true
  });
  ctx.on('agent/pre-step', async ({
    agent
  }, next) => {
    if (!owned(agent.session.id)) return next();
    if (!installed.has(agent)) {
      install(agent);
      mark('mcp-fence', {
        status: 'late-mount-rejected'
      });
      return {
        kind: 'reject'
      };
    }
    const defs = installed.get(agent).view(),
      visible = ctx.tools.getAll(agent);
    if (visible.length !== defs.length || !defs.every(d => visible.includes(d))) {
      mark('mcp-fence', {
        status: 'tool-view-mismatch',
        visible: visible.map(d => d.name)
      });
      return {
        kind: 'reject'
      };
    }
    mark('mcp-fence', {
      status: analyst.fence.toLowerCase() + '-pinned-tools',
      count: visible.length
    });
    return next();
  }, {
    prepend: true,
    global: true
  });
  return install;
}
