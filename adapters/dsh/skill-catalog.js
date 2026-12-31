import analyst from '#analyst';
import { querySkillRevision } from './query-skills.js';
import { setTimeout as delay } from 'node:timers/promises';
export function mountCatalog({
  ctx,
  skills,
  owned,
  mark,
  life
}) {
  const catalogVersion = {
    plugin_version: analyst.version,
    presentation_component: 'v3.8-native-group-charts',
    repair_revision: 'mapping-v3.5',
    skills_revision: querySkillRevision,
    gateway_mcp: 'sql-gateway-warehouse'
  };
  const catalogChecks = new WeakSet();
  mark('query-skills-catalog', {
    ...catalogVersion,
    status: 'awaiting-' + analyst.id + '-session'
  });
  const auditSkills = agent => {
    if (!owned(agent.session.id) || catalogChecks.has(agent)) return;
    catalogChecks.add(agent);
    const run = async () => {
      let catalog;
      for (let attempt = 0; attempt < 12; attempt++) {
        catalog = await skills.discover({
          scope: agent,
          signal: life.signal
        });
        if (catalog.status === 'ready') break;
        await delay(1000, undefined, {
          signal: life.signal,
          ref: false
        });
      }
      const {
        revision,
        status,
        found,
        complete
      } = catalog;
      if (!life.signal.aborted) mark('query-skills-catalog', {
        ...catalogVersion,
        revision,
        status,
        found,
        complete,
        session: agent.session.id
      });
    };
    void run().catch(() => {
      if (!life.signal.aborted) mark('query-skills-catalog', {
        ...catalogVersion,
        status: 'discovery-failed',
        session: agent.session.id
      });
    });
  };
  ctx.on('agent/created', ({
    agent
  }) => auditSkills(agent), {
    global: true
  });
  return {
    auditSkills
  };
}
