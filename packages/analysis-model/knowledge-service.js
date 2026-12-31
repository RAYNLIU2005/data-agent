import { isBuiltAnalysis } from './analysis-result.js';
// Trusted in-process handoff; no HTTP/MCP endpoint, no automatic persisted data.
// The caller's identity and consent/approval must be verified by the deployment.
export function createKnowledgeService({
  store,
  authorize,
  clock = Date.now,
  ttl_ms = 600000,
  capacity = 32
}) {
  if (!store || typeof authorize !== 'function' || !Number.isSafeInteger(ttl_ms) || ttl_ms <= 0 || ttl_ms > 3600000 || !Number.isSafeInteger(capacity) || capacity < 1 || capacity > 128) throw Error('KNOWLEDGE_SERVICE_CONFIG_INVALID');
  const pending = new Map();
  const allowed = (caller, action, payload) => {
    try {
      return authorize(structuredClone(caller), action, structuredClone(payload)) === true;
    } catch {
      return false;
    }
  };
  const prune = () => {
    for (const [id, p] of pending) if (p.expires <= clock()) pending.delete(id);
  };
  function offer(source, analysis) {
    prune();
    if (!isBuiltAnalysis(analysis) || !source?.tenant || !source.principal || !['dm', 'group'].includes(source.scope) || !source.chat) return {
      status: 'not_offered'
    };
    if (!allowed(source, 'offer_analysis', {
      analysis,
      origin: source
    })) return {
      status: 'not_offered'
    };
    const existing = pending.get(analysis.id);
    if (existing && JSON.stringify(existing.origin) !== JSON.stringify(source)) return {
      status: 'not_offered'
    };
    if (pending.size >= capacity && !pending.has(analysis.id)) pending.delete(pending.keys().next().value);
    pending.set(analysis.id, {
      origin: structuredClone(source),
      analysis,
      expires: clock() + ttl_ms
    });
    return {
      status: 'pending_approval',
      analysis_id: analysis.id
    };
  }
  function take(caller, id, action) {
    prune();
    const p = pending.get(id);
    if (!p || caller?.tenant !== p.origin.tenant || !allowed(caller, action, {
      analysis: p.analysis,
      origin: p.origin
    })) throw Error('KNOWLEDGE_HANDOFF_UNAVAILABLE');
    return p;
  }
  return {
    offer,
    archive(caller, id) {
      const p = take(caller, id, 'approve_archive');
      return store.archiveAnalysis(caller, p.analysis, {
        source_context: p.origin
      });
    },
    saveCandidate(caller, id, candidate_id, options = {}) {
      const p = take(caller, id, 'approve_insight');
      return store.create(caller, {
        analysis: p.analysis,
        candidate_id,
        source_context: p.origin,
        review_interval_days: options.review_interval_days,
        valid_until: options.valid_until
      });
    },
    reviseCandidate(caller, id, insight_id, expected, candidate_id, options = {}) {
      const p = take(caller, id, 'approve_revision');
      return store.revise(caller, insight_id, expected, {
        analysis: p.analysis,
        candidate_id,
        source_context: p.origin,
        reason: options.reason,
        decision: options.decision,
        review_interval_days: options.review_interval_days,
        valid_until: options.valid_until
      });
    },
    discard(caller, id) {
      take(caller, id, 'discard_analysis');
      return pending.delete(id);
    },
    clear() {
      pending.clear();
    }
  };
}
