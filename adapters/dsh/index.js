import {runtimeBinding} from './environment.js';
import {claimInstance} from './instance.js';
import analyst from '#analyst';
import { apply as odsGuide } from './ods-guide.js';
import { mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { appId } from './profile.js';
import { mountChat } from './chat.js';
import { mountDrainingChat } from './chat-lifecycle.js';
import { createWarehouseLookup } from '../../packages/connectors/gateway/gateway-client.js';
import { createProductionMetadataLookup } from '../../packages/connectors/openmetadata/production-metadata.js';
export const name = analyst.ingress,
  inject = ['im', 'imConnector', 'agents', 'tools', 'agentTeams', 'llm', 'skills'];
export function apply(ctx) {
  const binding=runtimeBinding(analyst);
  const {tenant,mappingEnvironment}=binding;
  if(!claimInstance(ctx,analyst.plugin))return;
  const bot = 'lark:' + appId,
    state = join(homedir(), '.local/state', analyst.state);
  mkdirSync(state, {
    recursive: true,
    mode: 0o700
  });
  const mark = (n, v) => writeFileSync(join(state, n + '.json'), JSON.stringify({
    time: new Date().toISOString(),
    ...v
  }), {
    mode: 0o600
  });
  const lookup = createWarehouseLookup({
    app: appId,
    tenant,
    getToken: binding.execution,
    mark
  });
  const metadataLookup = createProductionMetadataLookup({
    lookup,
    getToken: binding.metadata
  });
  odsGuide(ctx);
  void mountDrainingChat(ctx, (chatCtx, admitWork) => mountChat(chatCtx, {
    bot,
    state,
    tenant,
    appSecret:binding.appSecret,
    lookup,
    metadataLookup,
    mappingEnvironment
  }, mark, admitWork), mark);
  let busy = false,
    disposed = false;
  async function ensure() {
    if (disposed || busy) return;
    busy = true;
    try {
      const svc = ctx.imConnector;
      if (!svc.platforms().includes('lark')) return;
      let b = svc.list().find(x => x.appId === appId);
      if (!b) b = await svc.create({
        platform: 'lark',
        label: analyst.connectorLabel,
        appId: appId,
        secret: binding.appSecret(),
        options: {
          platform: 'feishu'
        },
        access: {
          chats: [],
          users: [],
          writable: true
        }
      });
      if (b.access.dispatch || !b.enabled) throw Error('unexpected persisted route');
      const s = svc.state(b.id);
      mark('host', {
        app: appId,
        kind: s.kind,
        status: s.status ?? null,
        version: analyst.version,
        analysis_revision: analyst.analysisRevision,
        planner_available: ctx.get('subagents')?.getProvider('spawn')?.inheritsParentContext === false
      });
    } catch {
      mark('host', {
        kind: 'setup-error'
      });
    } finally {
      busy = false;
    }
  }
  const timer = setInterval(ensure, 4000);
  ctx.effect(() => () => {
    disposed = true;
    clearInterval(timer);
  });
  void ensure();
}
