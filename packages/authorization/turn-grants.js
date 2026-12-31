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
      this.drop(session);
      return;
    }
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
    if (t.count !== 1 || kind !== 'im' || form !== 'relay' || !ownGrant) {
      t.life.abort();
      return;
    }
    if (grant.expires <= this.clock()) {
      t.expired = true;
      t.life.abort();
      return;
    }
    // Admission still requires the original fresh relay. Only this verified turn
    // receives a non-renewable execution lease; it cannot be replayed by a later turn.
    const ttl = executionWindowMs;
    t.grant = {
      ...grant,
      expires: this.clock() + ttl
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
    if (t.life.signal.aborted) throw Error('NO_LIVE_VERIFIED_EVENT');
    return {
      facts: t.grant.facts,
      signal: t.life.signal,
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
