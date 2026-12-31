import analyst from '#analyst';
import { createPresentationRuntime } from '../../packages/presentation/bot.mjs';
import { querySkills, resolveSkillRequest } from './query-skills.js';
export function createSkillSession({
  ctx,
  cwd,
  grants,
  life,
  mark,
  audit
}) {
  const skillViews = new WeakMap();
  const skills = querySkills(ctx.skills, cwd);
  const marketSkillName = 'market-analysis';
  const marketMemoryFile = 'references/market-memory.md';
  async function loadMarketContext(agent, requestId, deadline) {
    const started = Date.now();
    const signal = AbortSignal.any([life.signal, AbortSignal.timeout(Math.max(0, deadline - started))]);
    const options = {
      scope: agent,
      signal
    };
    try {
      signal.throwIfAborted();
      const [skill, memory] = await Promise.all([skills.load({
        name: marketSkillName
      }, options), skills.load({
        name: marketSkillName,
        reference: marketMemoryFile
      }, options)]);
      signal.throwIfAborted();
      if (Date.now() >= deadline) throw Error('FEISHU_EVENT_EXPIRED');
      audit(requestId, {
        stage: 'skill_preload',
        task_id: marketSkillName,
        status: 'success',
        started
      });
      mark('market-skill-preload', {
        status: 'loaded',
        name: marketSkillName,
        files: [skill.file, memory.file],
        session: agent.session.id,
        trace_id: requestId
      });
      return ['【本轮市场分析 Skill，由宿主加载】', skill.content, '【本轮市场部业务记忆，由宿主加载】', memory.content].join('\n\n');
    } catch (error) {
      audit(requestId, {
        stage: 'skill_preload',
        task_id: marketSkillName,
        status: 'failed',
        started
      });
      if (Date.now() >= deadline) throw Error('FEISHU_EVENT_EXPIRED');
      throw error;
    }
  }
  const loadQuerySkill = async (args, agent, signal) => {
    const started = Date.now();
    const result = await skills.load(args, {
      scope: agent,
      signal
    });
    signal.throwIfAborted();
    const {
      turn,
      grant
    } = grants.turns.get(agent.session.id);
    const {
      facts
    } = grant;
    mark('query-skill-load', {
      status: 'loaded',
      name: result.name,
      file: result.file,
      session: agent.session.id,
      turn,
      message_id: facts.id,
      trace_id: facts.requestId
    });
    audit(facts.requestId, {
      stage: 'skill_execution',
      task_id: result.name,
      tool_name: 'skill',
      turn,
      status: 'success',
      started
    });
    return result;
  };
  async function skillForTurn(context, args, agent) {
    if (!args || typeof args !== 'object' || Array.isArray(args)) throw Error('SKILL_FILE_NOT_ALLOWED');
    if (Object.keys(args).length === 0) {
      const started = Date.now();
      const {
        revision,
        status,
        complete,
        available
      } = await skills.discover({
        scope: agent,
        signal: context.signal
      });
      audit(context.facts.requestId, {
        stage: 'skill_discovery',
        tool_name: 'skill',
        turn: context.turn,
        status,
        started
      });
      return {
        revision,
        status,
        complete,
        skills: available
      };
    }
    const {
      facts,
      signal
    } = context;
    const {
      input,
      notice
    } = resolveSkillRequest(args);
    const view = skillView(facts, input.name);
    const file = input.reference ?? 'SKILL.md';
    if (input.name === marketSkillName && facts.marketContextLoaded && (file === 'SKILL.md' || file === marketMemoryFile)) {
      signal.throwIfAborted();
      return {
        name: input.name,
        file,
        already_loaded: true,
        ...notice
      };
    }
    const result = await readSkillOnce(view, input, agent, signal);
    if (notice) {
      signal.throwIfAborted();
      if (view.shown.has(file)) return {
        name: input.name,
        file,
        already_loaded: true,
        ...notice
      };
      view.shown.add(file);
      return {
        ...result,
        ...notice
      };
    }
    signal.throwIfAborted();
    if (view.shown.has(file)) return {
      name: args.name,
      file,
      already_loaded: true
    };
    const main = args.reference && !view.shown.has('SKILL.md') ? await readSkillOnce(view, {
      name: args.name
    }, agent, signal) : undefined;
    signal.throwIfAborted();
    if (view.shown.has(file)) return {
      name: args.name,
      file,
      already_loaded: true
    };
    view.shown.add(file);
    if (!main || view.shown.has(main.file)) return result;
    view.shown.add(main.file);
    return {
      ...result,
      instructions: main.content,
      references: main.references
    };
  }
  function skillView(facts, name) {
    let views = skillViews.get(facts);
    if (!views) {
      views = new Map();
      skillViews.set(facts, views);
    }
    let view = views.get(name);
    if (!view) {
      view = {
        reads: new Map(),
        shown: new Set()
      };
      views.set(name, view);
    }
    return view;
  }
  function readSkillOnce(view, input, agent, signal) {
    const key = input.reference === undefined ? 'main' : 'reference:' + input.reference;
    let pending = view.reads.get(key);
    if (!pending) {
      pending = loadQuerySkill(input, agent, signal).catch(error => {
        view.reads.delete(key);
        throw error;
      });
      view.reads.set(key, pending);
    }
    return pending;
  }
  const presentation = createPresentationRuntime({
    allowKpis: analyst.binding !== "probe",
    loadPresentation: async (agent, signal) => {
      const name = 'response-presentation';
      const {
        grant
      } = grants.turns.get(agent.session.id);
      const view = skillView(grant.facts, name);
      const [skill, contract] = await Promise.all([readSkillOnce(view, {
        name
      }, agent, signal), readSkillOnce(view, {
        name,
        reference: 'references/presentation-contract.md'
      }, agent, signal)]);
      view.shown.add(skill.file);
      view.shown.add(contract.file);
      return {
        skill: skill.content,
        contract: contract.content
      };
    }
  });
  return {
    skills,
    skillForTurn,
    loadMarketContext,
    marketSkillName,
    presentation
  };
}
