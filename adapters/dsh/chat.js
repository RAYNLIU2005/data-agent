import analyst from '#analyst';
import { SourceContinuity } from '../../packages/query/source-continuity.js';
import { feedback } from '../feishu/feedback.js';
import { fencePeers } from './team.js';
import { queryAuthorizationMinutes, TurnGrants } from '../../packages/authorization/turn-grants.js';
import { queryTrace } from './query-trace.js';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { createCsvExport } from '../feishu/csv-export.js';
import { mountRouting } from './turn-routing.js';
import { createSkillSession } from './skill-session.js';
import { mountTools } from './tool-session.js';
import { mountCatalog } from './skill-catalog.js';
import { mountOutput } from './output.js';
import { mountIngress } from './ingress.js';
import { mountSessionDisplay } from './session-display.js';
export { admit, resetChatConversation, wantsKpiCards } from './conversation.js';
export function mountChat(ctx, opts, mark, admitWork) {
  const cwd = join(opts.state, 'empty-workspace');
  mkdirSync(cwd, {
    recursive: true,
    mode: 0o700
  });
  const grants = new TurnGrants();
  const admitted = new Set();
  const sourceContinuity = new SourceContinuity();
  const audit = queryTrace(opts.state, mark),
    outputRequests = new Map();
  const owned = id => admitted.has(id) || (id?.startsWith('im-') && ctx.im.sessions.of(id)?.owner === analyst.owner);
  const ui = feedback(mark),
    life = new AbortController();
  fencePeers(ctx);
  ctx.effect(() => () => {
    life.abort();
    ui.close();
  });
  const exportCsv = createCsvExport({
    lookup: opts.lookup,
    mark,
    signal: life.signal
  });
  const {
    expired,
    blocked,
    outcome
  } = mountRouting({
    ctx,
    owned,
    grants,
    life,
    mark
  });
  const {
    skills,
    skillForTurn,
    loadMarketContext,
    marketSkillName,
    presentation
  } = createSkillSession({
    ctx,
    cwd,
    grants,
    life,
    mark,
    audit
  });
  const {
    csvAgent,
    install
  } = mountTools({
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
  });
  const {
    auditSkills
  } = mountCatalog({
    ctx,
    skills,
    owned,
    mark,
    life
  });
  mountOutput({
    ctx,
    opts,
    mark,
    outputRequests,
    life,
    audit,
    expired,
    outcome,
    exportCsv,
    presentation,
    ui
  });
  const display = mountSessionDisplay(ctx, cwd, mark);
  mountIngress({
    ctx,
    display,
    opts,
    mark,
    admitWork,
    grants,
    life,
    cwd,
    outputRequests,
    admitted,
    presentation,
    sourceContinuity,
    ui,
    audit,
    csvAgent,
    install,
    auditSkills,
    marketSkillName,
    loadMarketContext
  });
  mark('csv-export-startup', {
    status: 'ready',
    bot: opts.bot,
    pid: process.pid,
    revision: 8
  });
  mark('chat-reload', {
    status: 'ready',
    pid: process.pid,
    revision: 5,
    ...(analyst.preload ? {
      marketSkillPreload: 'before-analysis',
      marketSkillReceipt: 'visible'
    } : {}),
    queryAuthorizationMinutes
  });
  mark('card-then-csv-startup', {
    status: 'ready',
    pid: process.pid,
    revision: 1
  });
  mark('chart-repair-startup', {
    status: 'ready',
    pid: process.pid,
    revision: 1
  });
  mark('analysis-csv-startup', {
    status: 'ready',
    pid: process.pid,
    revision: 1
  });
}
