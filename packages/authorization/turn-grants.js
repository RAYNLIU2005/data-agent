import { createHash } from 'node:crypto';
export const queryAuthorizationMinutes = 20;
export const executionWindowMs = queryAuthorizationMinutes * 60_000;
export const admissionWindowMs = 120_000;

// Delivery IDs are constructed by DSH ImSessions before insertion into the model-visible surface.
export const deliveryId = (session, key) => 'im-' + createHash('sha256').update(`${session}|${key}`).digest('hex').slice(0, 32);
export class TurnGrants {
  constructor(clock = Date.now) {
    this.clock = clock;
    this.pending = new Map();
    this.turns = new Map();
  }
  enqueue(session, key, facts, deadline = Infinity) {
    const now = this.clock(),
      id = deliveryId(session, key);
    for (const [k, v] of this.pending) if (v.expires <= now) this.pending.delete(k);
    if (this.pending.has(id)) return;
    if (this.pending.size >= 512) throw Error('queue full');
    this.pending.set(id, {
      session,
      facts: Object.freeze({
        ...facts
      }),
      expires: Math.min(deadline, now + admissionWindowMs)
    });
  }
  // Only the trusted task runner can register a fresh delivery in its own isolated session.
  enqueueScheduled(session,id,facts,signal,valid,observe) {
    const now=this.clock();
    if (!session.startsWith('session-') || !id || this.pending.has(id) || this.pending.size>=512 ||
        this.turns.has(session) || signal.aborted || !valid() || !facts.scheduled || !facts.confirmation ||
        !Number.isSafeInteger(facts.expires) || facts.expires<=now) throw Error('INVALID_SCHEDULE_GRANT');
    const pending={session,facts:Object.freeze({...facts}),scheduled:true,signal,valid,observe,
      expires:Math.min(facts.expires,now+admissionWindowMs)};
    this.pending.set(id,pending);
    return ()=>{
      if (this.pending.get(id)===pending) this.pending.delete(id);
      this.drop(session);
    };
  }
  event(session, {
    type,
    data
  }) {
    if (type === 'turn/start') {
      this.drop(session);
      this.turns.set(session, {
        turn: data.turn,
        count: 0,
        life: new AbortController()
      });
      return;
    }
    const t = this.turns.get(session);
    if (!t) return;
    if (type === 'turn/end' && t.turn === data.turn) {
      if (t.grant?.scheduled && !t.life.signal.aborted && !t.grant.signal.aborted &&
          t.grant.expires>this.clock() && t.grant.valid()) t.grant.observe(type,data);
      this.drop(session);
      return;
    }
    if (type==='assistant/message' && t.grant?.scheduled && t.turn===data.turn)
      t.grant.observe(type,data);
    if (type !== 'user/message') return;
    const {
      kind,
      form
    } = data.source ?? {};
    // Only these host-generated events leave the grant unchanged.
    if (kind === 'runtime-context' && form === 'snapshot' || kind === 'repeat-tool-reminder' && form === 'notice') return;
    const grant = this.pending.get(data.id),
      ownGrant = grant !== undefined && grant.session === session;
    if (ownGrant) this.pending.delete(data.id);
    // A second human input, or an input with unverified origin, invalidates this turn.
    t.count++;
    const trusted=ownGrant && (grant.scheduled ?
      kind==='schedule' && !grant.signal.aborted && grant.valid() :
      kind==='im' && form==='relay');
    if (t.count !== 1 || !trusted) {
      t.life.abort();
      return;
    }
    if (grant.expires <= this.clock()) {
      t.expired = true;
      t.life.abort();
      return;
    }
    // A verified relay or a dedicated scheduled input grants exactly one non-renewable turn.
    const now=this.clock();
    const ttl = grant.scheduled ? Math.min(executionWindowMs,grant.facts.expires-now) : executionWindowMs;
    t.grant = {
      ...grant,
      expires: now + ttl
    };
    t.timer = setTimeout(() => {
      t.expired = true;
      t.life.abort();
    }, ttl);
    t.timer.unref?.();
  }
  claim(session) {
    const t = this.turns.get(session);
    if (!t || t.count !== 1) throw Error('NO_LIVE_VERIFIED_EVENT');
    if (t.expired) throw Error('FEISHU_EVENT_EXPIRED');
    if (!t.grant) throw Error('NO_LIVE_VERIFIED_EVENT');
    // Calls do not consume or renew this grant. Every call still goes through the gateway.
    if (t.grant.expires <= this.clock()) {
      t.life.abort();
      throw Error('FEISHU_EVENT_EXPIRED');
    }
    if (t.grant.scheduled && (t.grant.signal.aborted || !t.grant.valid())) t.life.abort();
    if (t.life.signal.aborted) throw Error('NO_LIVE_VERIFIED_EVENT');
    return {
      facts: t.grant.facts,
      signal: t.grant.scheduled ? AbortSignal.any([t.life.signal,t.grant.signal]) : t.life.signal,
      deadline: t.grant.expires
    };
  }
  drop(session) {
    const t = this.turns.get(session);
    clearTimeout(t?.timer);
    t?.life.abort();
    this.turns.delete(session);
  }
}
