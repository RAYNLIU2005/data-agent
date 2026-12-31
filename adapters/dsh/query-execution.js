import { rememberGrouped } from '../../packages/statistics/tool.js';
import { budgetHint } from '../../packages/query/analysis-guidance.js';
import { loadRegistry, digest } from '../../packages/knowledge/mapping/contracts.js';
import { collectCurrentMetadata, validateResolveArgs } from '../../packages/knowledge/mapping/resolver.js';
import { disclosableQueryArgs } from '../../packages/evidence/sql-evidence.js';
import { def, ontologyCall } from '../mcp/ontology.js';
import { QueryLedger, retryableGatewayResult } from '../../packages/query/query-flow.js';
import { scopedArgs, scopeInstruction } from '../../domains/marketing/ads-scope.js';
import { mcpCall } from '../mcp/gateway-mcp.js';
import { createHash } from 'node:crypto';
import { rememberAnalysisResult } from '../feishu/analysis-csv.js';
export function createQueryHandlers({
  mark,
  opts,
  presentation,
  audit,
  sourceContinuity
}) {
  const ledgers = new WeakMap();
  async function callGateway(context, name, args, retry) {
    const {
      facts,
      signal
    } = context;
    const deadline = AbortSignal.timeout(40000);
    const stop = AbortSignal.any([signal, deadline]);
    const observedFacts = retry ? {
      ...facts,
      trace: event => facts.trace?.({
        ...event,
        retry
      })
    } : facts;
    try {
      return await mcpCall(name, args, (n, a, requestSignal) => opts.lookup(observedFacts, requestSignal, n, a), stop);
    } catch (error) {
      signal.throwIfAborted();
      if (deadline.aborted || error?.name === 'TimeoutError') return {
        ok: false,
        status: 'timeout',
        code: 'GATEWAY_TIMEOUT'
      };
      throw error;
    }
  }
  function ledgerFor(facts) {
    let ledger = ledgers.get(facts);
    if (!ledger) {
      ledger = new QueryLedger();
      ledgers.set(facts, ledger);
    }
    return ledger;
  }
  function blockedScope(context, name, args) {
    const {
      id,
      turn,
      facts,
      signal
    } = context;
    const code = 'BUSINESS_SCOPE_MISMATCH';
    const call = ledgerFor(facts).run(name, args, () => {
      signal.throwIfAborted();
      const result = {
        ok: false,
        status: 'blocked',
        code,
        retryable: false,
        note: scopeInstruction(facts.taskScope)
      };
      const canonical = scopedArgs(facts.taskScope, name);
      if (canonical) presentation.capture(id, turn, name, canonical, result);
      audit(facts.requestId, {
        stage: 'orchestrator',
        tool_name: name,
        turn,
        status: 'blocked',
        code
      });
      return result;
    });
    if (call.reused) audit(facts.requestId, {
      stage: 'orchestrator',
      tool_name: name,
      turn,
      status: 'reused',
      code
    });
    return call.result.then(result => {
      signal.throwIfAborted();
      return call.reused ? {
        ...result,
        repeated: true,
        note: '相同参数已被拒绝且未执行。按本轮工具契约修正参数，或在现有授权范围内改用其他证据。'
      } : result;
    });
  }
  function runWarehouse(context, name, args) {
    const {
        id,
        turn,
        facts,
        signal
      } = context,
      scope = facts.taskScope;
    const presentationArgs = name === 'query_sql' ? {
      query_ref: createHash('sha256').update(JSON.stringify([args.sql, args.parameters ?? []])).digest('hex')
    } : args;
    const call = ledgerFor(facts).run(name, args, async retry => {
      const started = Date.now();
      let result;
      try {
        signal.throwIfAborted();
        // The data tools perform their own current field and authorization preflight at the gateway boundary.
        result = await callGateway(context, name, args, retry);
        signal.throwIfAborted();
        sourceContinuity.observe(id, facts, name, args, result);
        facts.coverage?.observe(name, args, result);
        if (name === 'query_sql') {
          rememberGrouped(facts, result);
          rememberAnalysisResult(facts.analysisResults, args, result);
          try {
            facts.chartEvidence.observe(args, result);
          } catch {
            audit(facts.requestId, {
              stage: 'chart_observation',
              status: 'rejected',
              code: 'CHART_OBSERVATION_UNAVAILABLE'
            });
          }
        }
        presentation.capture(id, turn, name, name === 'query_sql' ? {
          ...presentationArgs,
          ...disclosableQueryArgs(args, result)
        } : presentationArgs, result);
        return facts.coverage?.enabled ? {
          ...result,
          query_coverage: facts.coverage.snapshot()
        } : result;
      } catch (error) {
        presentation.capture(id, turn, name, presentationArgs, undefined, error);
        throw error;
      } finally {
        audit(facts.requestId, {
          stage: 'sql_gateway',
          tool_name: name,
          task_id: name,
          turn,
          status: result?.status ?? (result && result.ok !== false ? 'success' : 'failed'),
          code: result?.code,
          request_id: result?.request_id,
          http_status: result?.http_status,
          started,
          retry,
          resource: scope && scope.schema + '.' + scope.table
        });
      }
    }, {
      canRetry: retryableGatewayResult
    });
    if (call.reused) audit(facts.requestId, {
      stage: 'orchestrator',
      tool_name: name,
      turn,
      status: 'reused'
    });
    return call.result.then(result => {
      signal.throwIfAborted();
      if (call.reused && (result?.status === 'metadata_unavailable' || result?.ok === false && (!retryableGatewayResult(result) || call.retry >= 1))) {
        return {
          ...result,
          repeated: true,
          retryable: false,
          note: '沿用本轮相同参数的失败回执。没有新的查询结果，请根据实际状态补充证据或结束这一步。'
        };
      }
      if (name==='query_sql' && !scope && result?.ok && Number.isFinite(context.deadline)) {
        return {...result,analysis_budget:budgetHint(context.deadline)};
      }
      return result;
    });
  }
  function runOntology(context, args) {
    const {
      id,
      turn,
      facts,
      signal
    } = context;
    if (args?.mode === 'resolve_mapping') return (async () => {
      validateResolveArgs(args);
      const started = Date.now();
      const registry = loadRegistry();
      const deadline = AbortSignal.timeout(15000);
      const stop = AbortSignal.any([signal, deadline]);
      let observed = new Map();
      try {
        observed = await collectCurrentMetadata(registry, args, (name, input) => callGateway({
          ...context,
          signal: stop
        }, name, input, false), {
          signal: stop,
          scopeRestricted: Boolean(facts.taskScope)
        });
      } catch (error) {
        signal.throwIfAborted();
        if (!deadline.aborted) throw error;
      }
      const result = await ontologyCall(args, signal, {
        mappingMetadata: key => observed.get(key),
        mappingRegistryDigest: digest(registry),
        mappingEnvironment: opts.mappingEnvironment,
        mappingAsOf: new Date().toISOString().slice(0, 10)
      });
      signal.throwIfAborted();
      presentation.capture(id, turn, def.name, args, result);
      audit(facts.requestId, {
        stage: 'mapping_resolver',
        tool_name: def.name,
        turn,
        started,
        status: result.status
      });
      return result;
    })();
    return ledgerFor(facts).run(def.name, args, async () => {
      const started = Date.now();
      try {
        const result = await ontologyCall(args, signal);
        signal.throwIfAborted();
        presentation.capture(id, turn, def.name, args, result);
        mark('ontology', {
          mode: args.mode,
          version: result.version,
          scope: facts.scope,
          trace_id: facts.requestId
        });
        audit(facts.requestId, {
          stage: 'ontology_mcp',
          tool_name: def.name,
          turn,
          started,
          status: result.error ? 'failed' : 'success',
          code: result.error
        });
        return result;
      } catch (error) {
        presentation.capture(id, turn, def.name, args, undefined, error);
        audit(facts.requestId, {
          stage: 'ontology_mcp',
          tool_name: def.name,
          turn,
          started,
          status: 'failed',
          code: error.message
        });
        throw error;
      }
    }).result.then(result => {
      signal.throwIfAborted();
      return result;
    });
  }
  function runMetadata(context, name, operation, args) {
    const {
      id,
      turn,
      facts,
      signal
    } = context;
    return ledgerFor(facts).run(name, args, async () => {
      const started = Date.now();
      const result = await opts.metadataLookup(facts, signal, name, args);
      signal.throwIfAborted();
      presentation.capture(id, turn, operation, args, result);
      audit(facts.requestId, {
        stage: 'openmetadata_mcp',
        tool_name: name,
        turn,
        status: result.status,
        code: result.code,
        started
      });
      return result;
    }).result.then(result => {
      signal.throwIfAborted();
      return result;
    });
  }
  return {
    blockedScope,
    runWarehouse,
    runOntology,
    runMetadata
  };
}
