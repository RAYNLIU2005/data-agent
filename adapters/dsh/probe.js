import {runtimeBinding} from './environment.js';
import {claimInstance} from './instance.js';
import { admissionWindowMs } from '../../packages/authorization/turn-grants.js';
import analyst from '#analyst';
import { mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { mountChat } from './chat.js';
import { mountDrainingChat } from './chat-lifecycle.js';
import { createWarehouseLookup, discover, render } from '../../packages/connectors/gateway/gateway-client.js';
import { gatewayTransport } from '../../packages/connectors/gateway/endpoint.js';
import { createOpenMetadataLookup } from '../../packages/connectors/openmetadata/openmetadata-client.js';
export { discover, render };
export const name = 'desktop-gateway-probe';
export const inject = ['im', 'imConnector', 'agents', 'tools', 'agentTeams', 'llm', 'skills'];
const app = analyst.appId;
const bot = 'lark:' + app;
const chat = analyst.probeChat;
const user = analyst.probeUser;
const command = '桌面网关联调';
const state = join(homedir(), '.local/state', analyst.state);
export function context(session, tenant, now = Date.now()) {
  const message = session.message;
  const wire = message?.raw?.message;
  const sender = message?.raw?.sender;
  if (session.type !== 'message' || session.bot?.id !== bot || !tenant || sender?.tenant_key !== tenant || sender?.sender_type !== 'user' || sender?.sender_id?.open_id !== user || wire?.chat_type !== 'p2p' || wire.chat_id !== chat || wire.message_type !== 'text' || !/^om_[a-zA-Z0-9]+$/.test(wire.message_id) || message.id !== wire.message_id || !Number.isSafeInteger(+wire.create_time) || Math.abs(now - Number(wire.create_time)) > admissionWindowMs) return;
  let text;
  try {
    text = JSON.parse(wire.content).text;
  } catch {
    return;
  }
  if (text !== command) return;
  return {
    chat_type: 'p2p',
    chat_id: wire.chat_id,
    sender_open_id: sender.sender_id.open_id,
    app_id: app,
    message_id: wire.message_id
  };
}
export function apply(ctx) {
  const cfg=runtimeBinding(analyst);
  if(!claimInstance(ctx,analyst.plugin))return;
  mkdirSync(state, {
    recursive: true,
    mode: 0o700
  });
  const mark = (key, value) => writeFileSync(join(state, key + '.json'), JSON.stringify({
    time: new Date().toISOString(),
    ...value
  }), {
    mode: 0o600
  });
  const getToken=cfg.execution;
  const send=gatewayTransport(cfg.gateway);
  const live = new Map();
  ctx.on('satori/receive', session => {
    const verified = context(session, cfg.tenant);
    if (!verified) return;
    const now = Date.now();
    for (const [id, value] of live) if (value.until < now) live.delete(id);
    live.set(verified.message_id, {
      context: verified,
      until: now + admissionWindowMs
    });
  }, {
    prepend: true
  });
  ctx.on('im/message', async (event, next) => {
    if (event.bot.id !== bot || event.message.text.trim() !== command) return next();
    const id = event.message.referrer?.messageId;
    const verified = live.get(id);
    const done = {
      kind: 'handled',
      by: name
    };
    if (!verified || verified.until < Date.now() || event.message.chat.ref.id !== chat || event.message.sender.id !== user) return done;
    live.delete(id);
    let reply;
    try {
      const result = render(await discover(verified.context, cfg.tenant, getToken(), send));
      mark('gateway', result.receipt);
      reply = result.reply;
    } catch {
      mark('gateway', {
        ok: false
      });
      reply = '桌面版收到消息，但未取得网关回执。';
    }
    const sent = await event.reply(reply, {
      operationId: name + ':' + id
    });
    mark('reply', {
      status: sent?.status ?? 'unknown'
    });
    return done;
  }, {
    prepend: true
  });
  const lookup = createWarehouseLookup({
    app,
    tenant: cfg.tenant,
    getToken,
    mark,
    send
  });
  const metadataLookup = createOpenMetadataLookup({
    chat,
    user,
    getToken: cfg.metadata
  });
  void mountDrainingChat(ctx, (chatCtx, admit) => mountChat(chatCtx, {
    state,
    bot,
    chat,
    user,
    tenant: cfg.tenant,
    appSecret:cfg.appSecret,
    command,
    lookup,
    metadataLookup,
    mappingEnvironment: cfg.mappingEnvironment
  }, mark, admit), mark);
  let busy = false,
    closed = false;
  async function provision() {
    if (busy || closed) return;
    busy = true;
    try {
      const service = ctx.imConnector;
      if (!service.platforms().includes('lark')) return;
      let connection = service.list().find(value => value.appId === app);
      if (!connection) {
        connection = await service.create({
          platform: 'lark',
          label: '问数智能体测试 · Desktop',
          appId: app,
          secret: cfg.appSecret(),
          options: {
            platform: 'feishu'
          },
          access: {
            chats: [chat],
            users: [user],
            writable: true
          }
        });
      }
      const actual = service.state(connection.id);
      const expectedScope = connection.access.chats.length === 1 && connection.access.chats[0] === chat && connection.access.users.length === 1 && connection.access.users[0] === user && !connection.access.dispatch;
      if (!connection.enabled || !expectedScope) {
        mark('host', {
          kind: 'setup-error',
          code: 'Error',
          version: analyst.version,
          reason: !connection.enabled ? 'connector-disabled' : 'provision-scope-mismatch',
          connector_kind: actual.kind,
          connector_status: actual.status ?? null
        });
        return;
      }
      mark('host', {
        version: analyst.version,
        gateway: cfg.gateway,
        kind: actual.kind,
        status: actual.status ?? null
      });
    } catch (error) {
      mark('host', {
        kind: 'setup-error',
        code: error.code ?? error.name
      });
    } finally {
      busy = false;
    }
  }
  const timer = setInterval(provision, 4000);
  ctx.effect(() => () => {
    closed = true;
    clearInterval(timer);
    live.clear();
  });
  mark('host', {
    kind: 'loading'
  });
  void provision();
}
