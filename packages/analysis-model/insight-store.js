// Trusted service-side module. Do NOT register as an agent tool or pass model
// supplied caller contexts. Node >=22.13 with node:sqlite; not imported by bot.
import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { existsSync, openSync, closeSync, lstatSync, realpathSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { analysisDigest, isBuiltAnalysis } from './analysis-result.js';
import { VERSION, validate, insightSchema } from '../contracts/contracts.js';
const DAY = 86400000;
const assert = (ok, code) => {
  if (!ok) throw Error(code);
};
const clone = x => JSON.parse(JSON.stringify(x));
const nonblank = (x, n = 500) => typeof x === 'string' && x.trim() && x.length <= n && !/[\p{Cc}\p{Cf}]/u.test(x);
const date = x => {
  const n = Date.parse(x);
  assert(Number.isFinite(n), 'INSIGHT_DATE_INVALID');
  return new Date(n).toISOString();
};
const encode = x => JSON.stringify(x);
const uuid = x => typeof x === 'string' && /^[a-f0-9-]{36}$/i.test(x);
const relationTypes = new Set(['related_to', 'supports', 'contradicts', 'supersedes']);
const allowedStates = new Set(['draft', 'active', 'review_required', 'invalidated', 'superseded']);
function context(ctx) {
  assert(nonblank(ctx?.tenant, 128) && nonblank(ctx?.principal, 128), 'INSIGHT_TRUSTED_CONTEXT_REQUIRED');
  const scope = ctx.scope ?? 'management';
  assert(['dm', 'group', 'management'].includes(scope) && (scope === 'management' || nonblank(ctx.chat, 128)), 'INSIGHT_TRUSTED_SCOPE_REQUIRED');
  return {
    tenant: ctx.tenant,
    principal: ctx.principal,
    scope,
    ...(ctx.chat ? {
      chat: ctx.chat
    } : {})
  };
}
function reviewSchedule(now, days, validUntil) {
  assert(Number.isSafeInteger(days) && days >= 1 && days <= 366, 'INSIGHT_REVIEW_INTERVAL_INVALID');
  const until = validUntil === undefined || validUntil === null ? null : date(validUntil);
  assert(!until || Date.parse(until) > now, 'INSIGHT_VALID_UNTIL_INVALID');
  return {
    review_interval_days: days,
    next_review_at: new Date(now + days * DAY).toISOString(),
    valid_until: until
  };
}
// Store claims and evidence manifests, not raw data rows, SQL, credentials, question
// text or source identity. A digest is not a substitute for authorized audit retrieval.
export function insightSnapshot(a, candidateId) {
  assert(isBuiltAnalysis(a) && a.schema_version === VERSION && uuid(a.id), 'ANALYSIS_RESULT_REQUIRED');
  const i = a.insights.find(x => x.id === candidateId);
  assert(i, 'INSIGHT_CANDIDATE_UNKNOWN');
  const findings = a.findings.filter(f => i.finding_ids.includes(f.id));
  assert(findings.length === i.finding_ids.length && findings.length > 0, 'INSIGHT_FINDING_REQUIRED');
  const refs = new Set(findings.flatMap(f => f.refs));
  const calculations = a.calculations.filter(c => refs.has(c.id));
  const dataIds = new Set([...refs, ...calculations.flatMap(c => c.operands.map(o => o.dataset))]);
  const datasets = a.datasets.filter(d => dataIds.has(d.id));
  const used = new Set([...refs, ...datasets.map(d => d.evidence_id), ...a.semantic_refs.map(s => s.evidence_id)]);
  const evidence = a.evidence.filter(e => used.has(e.id));
  return {
    schema_version: VERSION,
    type: 'InsightKnowledge',
    analysis_id: a.id,
    analysis_digest: analysisDigest(a),
    analysis_created_at: a.created_at,
    candidate_id: i.id,
    title: i.title,
    scope: clone(a.scope),
    findings: clone(findings),
    interpretation: clone(i.interpretation),
    ...(i.impact ? {
      impact: i.impact
    } : {}),
    ...(i.recommendation ? {
      recommendation: clone(i.recommendation)
    } : {}),
    semantic_refs: clone(a.semantic_refs),
    limitations: clone(a.limitations),
    evidence: clone(evidence),
    data_manifests: datasets.map(d => ({
      id: d.id,
      evidence_id: d.evidence_id,
      columns: clone(d.columns),
      row_count: d.rows.length,
      coverage: d.coverage,
      shape: d.shape,
      digest: analysisDigest(d.rows)
    })),
    calculations: clone(calculations)
  };
}
function hasData(s) {
  return s.data_manifests.some(d => d.coverage === 'complete_returned_result' && d.row_count > 0 && s.evidence.some(e => e.id === d.evidence_id && e.request_id && e.source_kind === 'warehouse_result' && e.execution_status === 'success'));
}
export function effectiveValidity(record, {
  now = Date.now(),
  ontologyVersions = {}
} = {}) {
  assert(allowedStates.has(record.state), 'INSIGHT_STATE_INVALID');
  if (['invalidated', 'superseded'].includes(record.state)) return {
    status: record.state,
    reasons: [record.state]
  };
  const reasons = [];
  if (record.valid_until && Date.parse(record.valid_until) <= now) reasons.push('validity_expired');
  if (Date.parse(record.next_review_at) <= now) reasons.push('review_due');
  for (const s of record.knowledge.semantic_refs) {
    if (Object.hasOwn(ontologyVersions, s.node_id)) {
      const current = ontologyVersions[s.node_id],
        v = typeof current === 'string' ? current : current?.version;
      if (v && v !== s.ontology_version) reasons.push('ontology_version_changed:' + s.node_id);
      if (current?.extension_revision && s.ontology_revision && current.extension_revision !== s.ontology_revision) reasons.push('ontology_revision_changed:' + s.node_id);
      if (Number.isInteger(current?.mapping_revision) && Number.isInteger(s.mapping_revision) && current.mapping_revision !== s.mapping_revision) reasons.push('mapping_revision_changed:' + s.node_id);
      if (current?.base_sha256 && s.ontology_base_sha256 && current.base_sha256 !== s.ontology_base_sha256) reasons.push('ontology_base_changed:' + s.node_id);
      if (/^[a-f0-9]{64}$/.test(current?.semantic_spec_sha256 ?? '') && s.ontology_spec_sha256 && current.semantic_spec_sha256 !== s.ontology_spec_sha256) reasons.push('ontology_spec_changed:' + s.node_id);
    }
  }
  if (record.state === 'review_required') reasons.push('review_requested');
  return {
    status: reasons.length ? 'review_required' : record.state,
    reasons: [...new Set(reasons)]
  };
}
function secureFile(path) {
  if (path === ':memory:') return path;
  const p = resolve(path),
    dir = dirname(p),
    d = lstatSync(dir);
  assert(realpathSync(dir) === dir && d.isDirectory() && (d.mode & 0o077) === 0 && (!process.getuid || d.uid === process.getuid()), 'INSIGHT_PRIVATE_DIRECTORY_REQUIRED');
  if (!existsSync(p)) {
    const fd = openSync(p, 'wx', 0o600);
    closeSync(fd);
  }
  const s = lstatSync(p);
  assert(s.isFile() && !s.isSymbolicLink() && s.nlink === 1 && (s.mode & 0o077) === 0 && (!process.getuid || s.uid === process.getuid()), 'INSIGHT_PRIVATE_DATABASE_REQUIRED');
  return p;
}
export class InsightStore {
  #db;
  #authorize;
  #clock;
  constructor({
    path,
    authorize,
    clock = Date.now
  }) {
    assert(typeof path === 'string' && typeof authorize === 'function', 'INSIGHT_POLICY_REQUIRED');
    this.#authorize = authorize;
    this.#clock = clock;
    this.#db = new DatabaseSync(secureFile(path));
    this.#db.exec(`PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000; PRAGMA journal_mode=DELETE;
   CREATE TABLE IF NOT EXISTS analysis_artifacts(tenant TEXT NOT NULL,id TEXT NOT NULL,digest TEXT NOT NULL,payload TEXT NOT NULL,created_at TEXT NOT NULL,origin TEXT NOT NULL,PRIMARY KEY(tenant,id));
   CREATE TABLE IF NOT EXISTS insight_heads(tenant TEXT NOT NULL,id TEXT NOT NULL,version INTEGER NOT NULL,title TEXT NOT NULL,PRIMARY KEY(tenant,id));
   CREATE TABLE IF NOT EXISTS insight_origins(tenant TEXT NOT NULL,analysis_id TEXT NOT NULL,candidate_id TEXT NOT NULL,id TEXT NOT NULL,PRIMARY KEY(tenant,analysis_id,candidate_id),FOREIGN KEY(tenant,id) REFERENCES insight_heads(tenant,id));
   CREATE TABLE IF NOT EXISTS insight_versions(tenant TEXT NOT NULL,id TEXT NOT NULL,version INTEGER NOT NULL,payload TEXT NOT NULL,PRIMARY KEY(tenant,id,version),FOREIGN KEY(tenant,id) REFERENCES insight_heads(tenant,id));
   CREATE TABLE IF NOT EXISTS review_tasks(tenant TEXT NOT NULL,task_key TEXT NOT NULL,id TEXT NOT NULL,version INTEGER NOT NULL,reasons TEXT NOT NULL,created_at TEXT NOT NULL,status TEXT NOT NULL,PRIMARY KEY(tenant,task_key),FOREIGN KEY(tenant,id,version) REFERENCES insight_versions(tenant,id,version));
   CREATE TABLE IF NOT EXISTS insight_events(tenant TEXT NOT NULL,id TEXT NOT NULL,version INTEGER NOT NULL,action TEXT NOT NULL,actor TEXT NOT NULL,at TEXT NOT NULL,PRIMARY KEY(tenant,id,version),FOREIGN KEY(tenant,id,version) REFERENCES insight_versions(tenant,id,version));`);
  }
  close() {
    this.#db.close();
  }
  // Full result archival is separate and opt-in; may contain detail data.
  archiveAnalysis(caller, analysis, {
    source_context = caller
  } = {}) {
    const ctx = context(caller);
    assert(isBuiltAnalysis(analysis), 'ANALYSIS_RESULT_REQUIRED');
    const origin = context(source_context);
    assert(origin.tenant === ctx.tenant, 'INSIGHT_ACCESS_DENIED');
    this.#must(ctx, 'archive_analysis', {
      analysis,
      origin
    });
    const digest = analysisDigest(analysis);
    return this.#tx(() => {
      const prior = this.#db.prepare('SELECT digest,payload,origin FROM analysis_artifacts WHERE tenant=? AND id=?').get(ctx.tenant, analysis.id);
      if (prior) {
        this.#must(ctx, 'read_analysis', {
          analysis: JSON.parse(prior.payload),
          origin: JSON.parse(prior.origin)
        });
        assert(prior.digest === digest, 'ANALYSIS_ARCHIVE_CONFLICT');
        return {
          id: analysis.id,
          digest,
          already_archived: true
        };
      }
      this.#db.prepare('INSERT INTO analysis_artifacts VALUES(?,?,?,?,?,?)').run(ctx.tenant, analysis.id, digest, encode(analysis), analysis.created_at, encode(origin));
      return {
        id: analysis.id,
        digest,
        already_archived: false
      };
    });
  }
  getAnalysis(caller, id) {
    const ctx = context(caller);
    if (!uuid(id)) return null;
    const row = this.#db.prepare('SELECT digest,payload,origin FROM analysis_artifacts WHERE tenant=? AND id=?').get(ctx.tenant, id);
    if (!row) return null;
    const a = JSON.parse(row.payload);
    if (!this.#allow(ctx, 'read_analysis', {
      analysis: a,
      origin: JSON.parse(row.origin)
    })) return null;
    assert(analysisDigest(a) === row.digest, 'ANALYSIS_ARCHIVE_CORRUPT');
    return a;
  }
  #allow(ctx, action, row) {
    // Deny unless trusted synchronous policy explicitly returns true. Never use
    // creator equality or stored Gateway receipt as authorization.
    try {
      return this.#authorize(Object.freeze({
        ...ctx
      }), action, clone(row)) === true;
    } catch {
      return false;
    }
  }
  #must(ctx, action, row) {
    assert(this.#allow(ctx, action, row), 'INSIGHT_ACCESS_DENIED');
  }
  #tx(f) {
    this.#db.exec('BEGIN IMMEDIATE');
    try {
      const r = f();
      this.#db.exec('COMMIT');
      return r;
    } catch (e) {
      this.#db.exec('ROLLBACK');
      throw e;
    }
  }
  #raw(ctx, id, version) {
    if (!uuid(id)) return;
    const r = version === undefined ? this.#db.prepare('SELECT v.payload FROM insight_heads h JOIN insight_versions v USING(tenant,id,version) WHERE h.tenant=? AND h.id=?').get(ctx.tenant, id) : this.#db.prepare('SELECT payload FROM insight_versions WHERE tenant=? AND id=? AND version=?').get(ctx.tenant, id, version);
    return r && JSON.parse(r.payload);
  }
  #view(ctx, r) {
    return {
      ...clone(r),
      links: r.links.filter(l => {
        const target = this.#raw(ctx, l.target_id);
        return target && this.#allow(ctx, 'read', target);
      }),
      validity: effectiveValidity(r, {
        now: this.#clock()
      })
    };
  }
  #append(ctx, r, action) {
    validate(insightSchema, r);
    this.#db.prepare('INSERT INTO insight_versions VALUES(?,?,?,?)').run(ctx.tenant, r.id, r.version, encode(r));
    this.#db.prepare('UPDATE insight_heads SET version=?,title=? WHERE tenant=? AND id=?').run(r.version, r.knowledge.title, ctx.tenant, r.id);
    this.#db.prepare("UPDATE review_tasks SET status='obsolete' WHERE tenant=? AND id=? AND version<? AND status IN ('pending','dispatched')").run(ctx.tenant, r.id, r.version);
    this.#db.prepare('INSERT INTO insight_events VALUES(?,?,?,?,?,?)').run(ctx.tenant, r.id, r.version, action, ctx.principal, r.updated_at);
  }
  create(caller, {
    analysis,
    candidate_id,
    review_interval_days = 30,
    valid_until = null,
    source_context = caller
  }) {
    const ctx = context(caller),
      now = this.#clock(),
      knowledge = insightSnapshot(analysis, candidate_id),
      origin = context(source_context);
    assert(origin.tenant === ctx.tenant, 'INSIGHT_ACCESS_DENIED');
    const record = {
      schema_version: VERSION,
      type: 'Insight',
      id: randomUUID(),
      version: 1,
      state: 'draft',
      tenant: ctx.tenant,
      created_at: new Date(now).toISOString(),
      updated_at: new Date(now).toISOString(),
      ...reviewSchedule(now, review_interval_days, valid_until),
      knowledge,
      origin,
      links: [],
      review: {
        status: 'pending'
      }
    };
    this.#must(ctx, 'create', record);
    return this.#tx(() => {
      const seen = this.#db.prepare('SELECT id FROM insight_origins WHERE tenant=? AND analysis_id=? AND candidate_id=?').get(ctx.tenant, knowledge.analysis_id, knowledge.candidate_id);
      if (seen) {
        const prior = this.#raw(ctx, seen.id);
        assert(prior && this.#allow(ctx, 'read', prior), 'INSIGHT_ACCESS_DENIED');
        return this.#view(ctx, prior);
      }
      this.#db.prepare('INSERT INTO insight_heads VALUES(?,?,?,?)').run(ctx.tenant, record.id, 1, knowledge.title);
      this.#db.prepare('INSERT INTO insight_origins VALUES(?,?,?,?)').run(ctx.tenant, knowledge.analysis_id, knowledge.candidate_id, record.id);
      this.#append(ctx, record, 'create');
      return clone(record);
    });
  }
  get(caller, id, {
    version
  } = {}) {
    const ctx = context(caller);
    if (version !== undefined) assert(Number.isSafeInteger(version) && version >= 1, 'INSIGHT_VERSION_INVALID');
    const r = this.#raw(ctx, id, version);
    if (!r || !this.#allow(ctx, 'read', r)) return null;
    return this.#view(ctx, r);
  }
  history(caller, id) {
    const ctx = context(caller),
      head = this.#raw(ctx, id);
    if (!head || !this.#allow(ctx, 'read', head)) return [];
    return this.#db.prepare('SELECT payload FROM insight_versions WHERE tenant=? AND id=? ORDER BY version').all(ctx.tenant, id).map(r => JSON.parse(r.payload)).filter(r => this.#allow(ctx, 'read', r)).map(r => this.#view(ctx, r));
  }
  #scan(caller, predicate, limit) {
    const ctx = context(caller);
    assert(Number.isSafeInteger(limit) && limit >= 1 && limit <= 100, 'INSIGHT_LIMIT_INVALID');
    const out = [];
    const query = this.#db.prepare('SELECT v.payload FROM insight_heads h JOIN insight_versions v USING(tenant,id,version) WHERE h.tenant=? ORDER BY h.id');
    for (const raw of query.iterate(ctx.tenant)) {
      const r = JSON.parse(raw.payload);
      if (predicate(r) && this.#allow(ctx, 'read', r)) {
        out.push(this.#view(ctx, r));
        if (out.length >= limit) break;
      }
    }
    return out;
  }
  search(caller, {
    query = '',
    node_id,
    state,
    limit = 50
  } = {}) {
    assert(typeof query === 'string' && query.length <= 200 && (!state || allowedStates.has(state)), 'INSIGHT_SEARCH_INVALID');
    const q = query.toLowerCase();
    return this.#scan(caller, r => (!state || r.state === state) && (!node_id || r.knowledge.semantic_refs.some(s => s.node_id === node_id)) && [r.knowledge.title, r.knowledge.scope.subject, r.knowledge.scope.objective, ...r.knowledge.findings.map(f => f.text)].some(v => v.toLowerCase().includes(q)), limit);
  }
  due(caller, {
    ontologyVersions = {},
    limit = 50
  } = {}) {
    assert(ontologyVersions && typeof ontologyVersions === 'object' && !Array.isArray(ontologyVersions), 'INSIGHT_ONTOLOGY_VERSIONS_INVALID');
    const now = this.#clock();
    return this.#scan(caller, r => effectiveValidity(r, {
      now,
      ontologyVersions
    }).status === 'review_required', limit).map(r => ({
      ...r,
      validity: effectiveValidity(r, {
        now,
        ontologyVersions
      })
    }));
  }
  scheduleDue(caller, {
    ontologyVersions = {},
    limit = 100
  } = {}) {
    const ctx = context(caller);
    assert(Number.isSafeInteger(limit) && limit >= 1 && limit <= 100, 'INSIGHT_LIMIT_INVALID');
    return this.#tx(() => {
      const tasks = [],
        now = this.#clock();
      const rows = this.#db.prepare('SELECT v.payload FROM insight_heads h JOIN insight_versions v USING(tenant,id,version) WHERE h.tenant=? ORDER BY h.id');
      for (const row of rows.iterate(ctx.tenant)) {
        const r = JSON.parse(row.payload),
          validity = effectiveValidity(r, {
            now,
            ontologyVersions
          });
        if (validity.status !== 'review_required' || !this.#allow(ctx, 'read', r) || !this.#allow(ctx, 'schedule_review', r)) continue;
        const reasons = validity.reasons.slice().sort(),
          key = analysisDigest([r.id, r.version, reasons]);
        const change = this.#db.prepare("INSERT OR IGNORE INTO review_tasks VALUES(?,?,?,?,?,?,'pending')").run(ctx.tenant, key, r.id, r.version, encode(reasons), new Date(this.#clock()).toISOString());
        if (change.changes) tasks.push({
          idempotency_key: key,
          tenant: ctx.tenant,
          insight_id: r.id,
          expected_version: r.version,
          reasons
        });
        if (tasks.length >= limit) break;
      }
      return tasks;
    });
  }
  pendingReviews(caller, {
    limit = 50
  } = {}) {
    const ctx = context(caller);
    assert(Number.isSafeInteger(limit) && limit >= 1 && limit <= 100, 'INSIGHT_LIMIT_INVALID');
    const out = [];
    for (const t of this.#db.prepare("SELECT * FROM review_tasks WHERE tenant=? AND status='pending' ORDER BY created_at, task_key").iterate(ctx.tenant)) {
      const r = this.#raw(ctx, t.id);
      if (!r || r.version !== t.version || !this.#allow(ctx, 'read', r) || !this.#allow(ctx, 'schedule_review', r)) continue;
      out.push({
        idempotency_key: t.task_key,
        tenant: ctx.tenant,
        insight_id: t.id,
        expected_version: t.version,
        reasons: JSON.parse(t.reasons)
      });
      if (out.length >= limit) break;
    }
    return out;
  }
  markReviewDispatched(caller, key) {
    const ctx = context(caller);
    return this.#tx(() => {
      const t = this.#db.prepare("SELECT * FROM review_tasks WHERE tenant=? AND task_key=? AND status='pending'").get(ctx.tenant, key);
      if (!t) return false;
      const r = this.#raw(ctx, t.id);
      if (!r || r.version !== t.version || !this.#allow(ctx, 'read', r) || !this.#allow(ctx, 'schedule_review', r)) return false;
      return this.#db.prepare("UPDATE review_tasks SET status='dispatched' WHERE tenant=? AND task_key=? AND status='pending'").run(ctx.tenant, key).changes === 1;
    });
  }
  #mutate(caller, id, expected, action, transform) {
    const ctx = context(caller);
    assert(Number.isSafeInteger(expected) && expected >= 1, 'INSIGHT_EXPECTED_VERSION_REQUIRED');
    return this.#tx(() => {
      const prior = this.#raw(ctx, id);
      assert(prior && this.#allow(ctx, 'read', prior), 'INSIGHT_ACCESS_DENIED');
      this.#must(ctx, action, prior);
      assert(prior.version === expected, 'INSIGHT_VERSION_CONFLICT');
      assert(!['invalidated', 'superseded'].includes(prior.state), 'INSIGHT_TERMINAL_STATE');
      const now = this.#clock();
      const next = {
        ...transform(clone(prior), ctx, now),
        version: expected + 1,
        updated_at: new Date(now).toISOString()
      };
      this.#must(ctx, action, next);
      this.#append(ctx, next, action);
      return this.#view(ctx, next);
    });
  }
  // Review is a trusted human/service operation, not model confidence.
  activate(caller, id, expected, {
    reason,
    review_interval_days,
    valid_until
  } = {}) {
    assert(nonblank(reason), 'INSIGHT_REVIEW_REASON_REQUIRED');
    return this.#mutate(caller, id, expected, 'activate', (r, ctx, now) => {
      assert(r.state === 'draft' && effectiveValidity(r, {
        now
      }).status === 'draft' && hasData(r.knowledge), 'INSIGHT_ACTIVATION_REQUIRES_DATA');
      return {
        ...r,
        state: 'active',
        ...reviewSchedule(now, review_interval_days ?? r.review_interval_days, valid_until ?? r.valid_until),
        review: {
          status: 'confirmed',
          reason,
          reviewed_at: new Date(now).toISOString()
        }
      };
    });
  }
  revise(caller, id, expected, {
    analysis,
    candidate_id,
    reason,
    decision = 'draft',
    review_interval_days,
    valid_until,
    source_context = caller
  }) {
    assert(nonblank(reason) && ['draft', 'confirmed'].includes(decision), 'INSIGHT_REVIEW_INVALID');
    const knowledge = insightSnapshot(analysis, candidate_id),
      origin = context(source_context);
    return this.#mutate(caller, id, expected, 'revise', (r, ctx, now) => {
      assert(origin.tenant === ctx.tenant, 'INSIGHT_ACCESS_DENIED');
      assert(knowledge.analysis_id !== r.knowledge.analysis_id, 'INSIGHT_FRESH_ANALYSIS_REQUIRED');
      if (decision === 'confirmed') {
        const oldReceipts = new Set(r.knowledge.evidence.map(e => e.request_id).filter(Boolean));
        assert(hasData(knowledge) && knowledge.data_manifests.some(d => d.coverage === 'complete_returned_result' && d.row_count > 0 && knowledge.evidence.some(e => e.id === d.evidence_id && e.source_kind === 'warehouse_result' && e.execution_status === 'success' && e.request_id && !oldReceipts.has(e.request_id))), 'INSIGHT_FRESH_EVIDENCE_REQUIRED');
        assert(Date.parse(knowledge.analysis_created_at) >= Date.parse(r.knowledge.analysis_created_at), 'INSIGHT_FRESH_EVIDENCE_REQUIRED');
        this.#must(ctx, 'confirm', {
          ...r,
          knowledge,
          origin
        });
      }
      return {
        ...r,
        knowledge,
        origin,
        state: decision === 'confirmed' ? 'active' : 'draft',
        ...reviewSchedule(now, review_interval_days ?? r.review_interval_days, valid_until ?? null),
        review: {
          status: decision === 'confirmed' ? 'confirmed' : 'pending',
          reason,
          reviewed_at: new Date(now).toISOString()
        }
      };
    });
  }
  transition(caller, id, expected, {
    state,
    reason
  }) {
    assert(['review_required', 'invalidated', 'superseded'].includes(state) && nonblank(reason), 'INSIGHT_TRANSITION_INVALID');
    return this.#mutate(caller, id, expected, 'transition:' + state, (r, ctx, now) => {
      if (state === 'superseded') throw Error('INSIGHT_USE_SUPERSEDE');
      return {
        ...r,
        state,
        review: {
          status: state,
          reason,
          reviewed_at: new Date(now).toISOString()
        }
      };
    });
  }
  link(caller, id, expected, {
    type,
    target_id
  }) {
    assert(relationTypes.has(type) && uuid(target_id) && target_id !== id, 'INSIGHT_RELATION_INVALID');
    return this.#mutate(caller, id, expected, 'link', (r, ctx) => {
      const target = this.#raw(ctx, target_id);
      assert(target && this.#allow(ctx, 'read', target) && this.#allow(ctx, 'link_target', target), 'INSIGHT_ACCESS_DENIED');
      assert(r.links.length < 100 && !r.links.some(l => l.type === type && l.target_id === target_id), 'INSIGHT_RELATION_DUPLICATE_OR_LIMIT');
      return {
        ...r,
        links: [...r.links, {
          type,
          target_id,
          target_version: target.version
        }]
      };
    });
  }
  // A replacement is linked to the original and the original is closed atomically.
  supersede(caller, id, expected, {
    replacement_id,
    reason
  }) {
    assert(uuid(replacement_id) && replacement_id !== id && nonblank(reason), 'INSIGHT_REPLACEMENT_INVALID');
    return this.#mutate(caller, id, expected, 'supersede', (r, ctx, now) => {
      const target = this.#raw(ctx, replacement_id);
      assert(target && this.#allow(ctx, 'read', target) && this.#allow(ctx, 'link_target', target) && effectiveValidity(target, {
        now
      }).status === 'active', 'INSIGHT_REPLACEMENT_UNAVAILABLE');
      return {
        ...r,
        state: 'superseded',
        links: [...r.links, {
          type: 'superseded_by',
          target_id: replacement_id,
          target_version: target.version
        }],
        review: {
          status: 'superseded',
          reason,
          reviewed_at: new Date(now).toISOString()
        }
      };
    });
  }
  events(caller, id) {
    const ctx = context(caller),
      head = this.#raw(ctx, id);
    if (!head || !this.#allow(ctx, 'audit', head)) return [];
    return this.#db.prepare('SELECT version,action,actor,at FROM insight_events WHERE tenant=? AND id=? ORDER BY version').all(ctx.tenant, id).filter(e => {
      const r = this.#raw(ctx, id, e.version);
      return r && this.#allow(ctx, 'audit', r);
    });
  }
}
// The caller supplies a trusted review queue. No re-query, credential replay,
// state promotion, or automatic conclusion happens in a timer.
export function createReviewRunner({
  store,
  caller,
  enqueue,
  ontologyVersions = () => ({}),
  interval_ms = 3600000,
  onError = () => {}
}) {
  assert((enqueue === undefined || typeof enqueue === 'function') && Number.isSafeInteger(interval_ms) && interval_ms >= 1000, 'INSIGHT_REVIEW_RUNNER_INVALID');
  let timer,
    busy = false,
    stopped = false;
  async function tick() {
    if (busy || stopped) return {
      scheduled: 0,
      skipped: true
    };
    busy = true;
    try {
      const tasks = store.scheduleDue(caller, {
        ontologyVersions: await ontologyVersions(),
        limit: 100
      });
      let forwarded = 0;
      // Optional bridge receives pending durable tasks; the bridge must use the
      // supplied idempotency key. Failure does not lose the task.
      if (enqueue) for (const task of store.pendingReviews(caller, {
        limit: 100
      })) {
        if (stopped) break;
        if ((await enqueue(task)) === true && store.markReviewDispatched(caller, task.idempotency_key)) forwarded++;
      }
      return {
        scheduled: tasks.length,
        forwarded
      };
    } finally {
      busy = false;
    }
  }
  return {
    tick,
    start() {
      if (!timer && !stopped) {
        timer = setInterval(() => {
          void tick().catch(onError);
        }, interval_ms);
        timer.unref?.();
      }
    },
    stop() {
      stopped = true;
      clearInterval(timer);
      timer = undefined;
    }
  };
}
