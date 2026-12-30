import { constants } from 'node:fs';
import { open, realpath } from 'node:fs/promises';
import { join } from 'node:path';
import { invoke } from './runtime-binding.js';

const references = new Map([
  ['csv-export', []],
  ['ace-data-analysis', ['references/ace-memory.md']],
  ['market-analysis', ['references/market-memory.md']],
  ['metadata-query', ['references/asset-validation.md']],
  ['metric-query', ['references/metric-validation.md']],
  ['detail-query', ['references/detail-validation.md']],
  ['aggregation-query', ['references/aggregation-checks.md', 'references/statistical-validation.md', 'references/analysis-datasets.md']],
  ['response-presentation', ['references/presentation-contract.md','references/analysis-model.md','references/delivery-decisions.md']],
  ['insight-analysis', ['references/lifecycle.md']],
  ['source', ['references/tools.md']],
  ['create-viz', ['references/CONNECTORS.md', 'references/upstream-skill.md']],
  ['data-visualization', ['references/upstream-skill.md']],
  ['qadataskills', ['references/report.md', 'references/problem-framing.md', 'references/framework-generation.md', 'references/analytical-methods.md', 'references/iterative-exploration.md', 'references/cases.md']],
  ['relational-query', ['references/execution-validation.md', 'references/join-patterns.md']],
  ['process-analysis', ['references/cohort-funnel.md', 'references/temporal-state.md']],
  ['diagnostic-decision', ['references/causal-decision.md', 'references/decomposition.md']],
  ['ontology-context', ['references/evidence-adapter.md', 'references/mcp-contract.md', 'references/mapping-resolver.md']],
]);

const names = [...references.keys()];
const maxBytes = 65536;
export const querySkillRevision = 'enterprise-query-mapping-v3.8-skill-reference';

export function resolveSkillRequest(input) {
  const allowed = references.get(input.name);
  if (!allowed || input.reference === undefined || allowed.includes(input.reference)) return { input };
  return {
    input: { name: input.name },
    notice: {
      code: 'REFERENCE_NOT_IN_SKILL',
      detail: allowed.length
        ? '指定的参考文件不属于此技能。已改为读取技能主文件，若需要参考文件，只使用本技能返回的 references。'
        : '此技能没有参考文件。只需读取主文件。',
      references: [...allowed],
    },
  };
}

export const querySkillTool = {
  name: 'skill',
  description: '查看独立专业 Skill。传 {} 查看能力目录及各自允许的 references，传 name 读取主文件（按需选择专属参考）。CSV 导出技能只有主文件，请调用 skill({name:"csv-export"}) 并省略 reference。market-analysis 及其业务记忆由市场机器人在每轮分析前加载，可直接使用本轮宿主提供的内容。ACE 组、Shopify 经营、断货和广告 Tier 考核按需加载 ace-data-analysis。复杂、开放、追问、质疑可用 qadataskills 理解目的与生成框架；可信多组比较、趋势或用户要求图表时优先考虑 data-visualization、response-presentation 的适用指导与可交付图形。按当前能力、权限及证据选择，不强制固定调用链、全量加载或每题作图；局部受限保留合法核心成果。',
  host: 'independent',
  parameters: {
    type: 'object',
    additionalProperties: false,
    properties: {
      name: { type: 'string', enum: names },
      reference: { type: 'string', enum: [...references.values()].flat(),
        description: '仅与该 name 一起使用，必须是 discover 或主 SKILL.md 返回的该 Skill 专属参考文件路径；未确定时省略 reference 读取主文件。' },
    },
  },
  output: { schema: { type: 'string' }, render: (_args, text) => [{ type: 'text', text }] },
  execute: async (args, exec) => JSON.stringify(await invoke('skill', args, exec)),
};

export function querySkills(registry, cwd) {
  const workspaceRoot = join(cwd, '.dsh', 'skills');
  const skillDirectory = name => join(workspaceRoot, name);
  const lookup = ({ scope, signal }) => ({ cwd, scope, signal });
  const isAllowedEntry = (entry, name) => entry?.name === name
    && entry.provider === 'filesystem'
    && entry.source === 'project-dsh'
    && entry.invocation?.modelInvocable === true
    && entry.resourceBase?.kind === 'directory'
    && entry.resourceBase.host === undefined
    && entry.resourceBase.path === skillDirectory(name);

  async function assertLocalFile(path) {
    if (await realpath(path) !== path) throw Error('SKILL_FILE_NOT_LOCAL');
  }

  return {
    async discover(options) {
      const { skills, complete } = await registry.snapshot(lookup(options));
      options.signal.throwIfAborted();
      const available = names.flatMap(name => {
        const entry = skills.find(entry => isAllowedEntry(entry, name));
        return entry && typeof entry.description === 'string' && entry.description.trim()
          ? [{ name, description: entry.description, references: [...references.get(name)] }]
          : [];
      });
      const found = available.map(skill => skill.name);
      return { revision: querySkillRevision, status: complete && found.length === names.length ? 'ready' : 'incomplete',
        found, complete, available };
    },
    async load(args, options) {
      const name = args?.name;
      const reference = args?.reference;
      const allowed = references.get(name);
      if (!allowed || (reference !== undefined && !allowed.includes(reference))) {
        throw Error('SKILL_FILE_NOT_ALLOWED');
      }

      const directory = skillDirectory(name);
      const main = join(directory, 'SKILL.md');
      options.signal.throwIfAborted();
      await assertLocalFile(main);
      const skill = await registry.get(name, lookup(options));
      options.signal.throwIfAborted();
      if (!isAllowedEntry(skill, name) || skill.path !== main) throw Error('SKILL_NOT_DISCOVERED');
      if (reference === undefined) {
        return { name, file: 'SKILL.md', references: allowed, content: skill.content };
      }

      const path = join(directory, reference);
      await assertLocalFile(path);
      const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
      try {
        const stat = await handle.stat();
        if (!stat.isFile() || stat.size > maxBytes) throw Error('SKILL_FILE_NOT_READABLE');
        const bytes = await handle.readFile({ signal: options.signal });
        if (bytes.length > maxBytes) throw Error('SKILL_FILE_NOT_READABLE');
        return { name, file: reference, content: new TextDecoder('utf-8', { fatal: true }).decode(bytes) };
      } finally {
        await handle.close();
      }
    },
  };
}
