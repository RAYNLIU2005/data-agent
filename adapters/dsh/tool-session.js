import { statisticsTool } from '../../packages/statistics/tool.js';
import { def } from '../mcp/ontology.js';
import { installFence } from './tool-fence.js';
import { querySkillTool } from './query-skills.js';
import { withinAdsScope } from '../../domains/marketing/ads-scope.js';
import { bind } from './runtime-binding.js';
import { validate } from '../mcp/gateway-mcp.js';
import { directoryOperation } from '../../packages/connectors/openmetadata/openmetadata-client.js';
import { createCsvAgent } from '../feishu/csv-export.js';
import { createAnalysisCsvTool } from '../feishu/analysis-csv.js';
import { createQueryHandlers } from './query-execution.js';
export function mountTools({
  ctx,
  opts,
  mark,
  owned,
  grants,
  life,
  audit,
  expired,
  blocked,
  presentation,
  exportCsv,
  skillForTurn,
  outputRequests,
  sourceContinuity
}) {
  const {
    blockedScope,
    runWarehouse,
    runOntology,
    runMetadata
  } = createQueryHandlers({
    mark,
    opts,
    presentation,
    audit,
    sourceContinuity
  });
  const presentedFacts = facts => ({
    id: facts.id,
    question: facts.rawQuestion,
    requestId: facts.requestId,
    chartEvidence: facts.chartEvidence,
    taskScope: facts.taskScope
  });
  function liveContext(id, signal) {
    let grant;
    try {
      grant = grants.claim(id);
    } catch (error) {
      const active = grants.turns.get(id);
      if (error.message === 'FEISHU_EVENT_EXPIRED' && active) expired.set(id, active.turn);
      audit(active?.grant?.facts.requestId, {
        stage: 'identity_validation',
        turn: active?.turn,
        status: 'blocked',
        code: error.message
      });
      throw error;
    }
    const {
      turn
    } = grants.turns.get(id);
    presentation.begin(id, turn, {
      ...presentedFacts(grant.facts),
      deadline: grant.deadline
    });
    return {
      id,
      turn,
      facts: grant.facts,
      deadline: grant.deadline,
      signal: AbortSignal.any([signal, grant.signal, life.signal])
    };
  }
  const verifiedToolContext = exec => {
    if (!exec.agent || !exec.toolStep || exec.parent || !owned(exec.agent.session.id)) throw Error('NO_VERIFIED_FEISHU_TURN');
    return liveContext(exec.agent.session.id, exec.signal);
  };
  const csvAgent = createCsvAgent({
    exportCsv,
    lookup: opts.lookup,
    mark,
    signal: life.signal,
    contextFor: verifiedToolContext
  });
  const analysisCsvTool = createAnalysisCsvTool({
    contextFor: verifiedToolContext
  });
  const presentationTools = presentation.definitions(verifiedToolContext, record => {
    const requestId = outputRequests.get(record.message_id)?.requestId;
    if (record.tool !== 'chart_plan') mark(record.tool === 'prepare_presentation' ? 'presentation-prepare' : 'presentation-plan', {
      ...record,
      trace_id: requestId
    });
    audit(requestId, {
      stage: record.tool,
      tool_name: record.tool,
      turn: record.turn,
      status: record.status,
      code: record.code,
      started: record.started,
      request_id: record.request_id
    });
  });
  const install = installFence(ctx, owned, mark, [querySkillTool, csvAgent.tool, analysisCsvTool, statisticsTool(verifiedToolContext,audit), ...presentationTools]);
  ctx.on('session/event', (s, event) => {
    if (!owned(s.id)) return;
    grants.event(s.id, event);
    // The output adapter may run after turn/end. Keep the original deadline with this message only.
    const verified = grants.turns.get(s.id)?.grant;
    const request = verified && outputRequests.get(verified.facts.id);
    if (request && request.requestId === verified.facts.requestId) request.deadline = verified.expires;
    const active = grants.turns.get(s.id);
    if (event.type === 'user/message' && active?.count > 1 && active.life.signal.aborted) blocked.set(s.id, active.turn);
  });
  ctx.on('agent/disposed', ({
    agent
  }) => {
    grants.drop(agent.session.id);
    presentation.drop(agent.session.id);
  });
  ctx.effect(() => bind(async (name, args, exec) => {
    const context = verifiedToolContext(exec);
    const {
      facts
    } = context;
    if (name === querySkillTool.name) return skillForTurn(context, args, exec.agent);
    if (name === def.name) return runOntology(context, args);
    const directory = directoryOperation(name);
    if (directory) {
      if (facts.taskScope && !withinAdsScope(facts.taskScope, directory, args)) return blockedScope(context, directory, args);
      return runMetadata(context, name, directory, args);
    }
    try {
      validate(name, args);
    } catch (error) {
      const result = {
        ok: false,
        status: 'invalid_request',
        code: name === 'query_sql' && ['SQL_PARAMETER_MISMATCH', 'SQL_SINGLE_STATEMENT_REQUIRED', 'SQL_UNCLOSED_LITERAL'].includes(error?.message)
          ? error.message : 'INVALID_ARGUMENTS',
        stage: 'validation',
        retryable: false,
        business_sql_executed: false
      };
      audit(facts.requestId, {
        stage: 'tool_validation',
        tool_name: name,
        turn: context.turn,
        status: result.status,
        code: result.code
      });
      return result;
    }
    if (facts.taskScope) {
      const authorized = withinAdsScope(facts.taskScope, name, args);
      if (!authorized) return blockedScope(context, name, args);
      args = authorized;
    }
    return runWarehouse(context, name, args);
  }));
  return {
    csvAgent,
    install
  };
}
