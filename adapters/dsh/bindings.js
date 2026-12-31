import { join } from 'node:path';
export const privateDir = 'lark-agents-lab-2b354c4/private';
export const bindingFile = p => ({probe:'official-gateway-secondary-oa.json',tenant:'binding.json',openclaw:'openclaw.json'})[p.binding];

export function validateBinding(analyst, base, raw) {
  const {appId}=analyst;
  if (analyst.binding === 'probe') {
    if (raw.app_id !== appId || raw.data_source_id !== 'data' || !raw.tenant_key) throw Error('wrong application binding');
    return {tenant:raw.tenant_key};
  }
  if (analyst.binding === 'tenant') {
    const binding = raw;
    if (binding.appId !== appId || typeof binding.tenantKey !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(binding.tenantKey)) throw Error('analyst binding mismatch');
    return {
      tenant: binding.tenantKey
    };
  }
  if (analyst.binding !== 'openclaw') throw Error('unexpected binding');
  const c = raw,
    a = c.channels.feishu.accounts[appId],
    g = c.plugins.entries['gl-data-gateway'].config;
  if (a?.appId !== appId || a.enabled !== true || a.appSecret?.provider !== 'feishu' || a.appSecret?.source !== 'file' || g.expectedAppId !== appId || g.baseUrl !== 'https://ai-chat-gateway.gl-inet.net' || g.legacyDataSourceId !== 'data' || g.tokenFile !== join(base, 'secrets/execution') || typeof g.expectedTenantKey !== 'string' || !g.expectedTenantKey || a.groupSessionScope !== 'group_sender' || a.requireMention !== true || a.dmPolicy !== 'open' || a.groupPolicy !== 'open') throw Error('production binding mismatch');
  return {
    tenant: g.expectedTenantKey,
    mappingEnvironment: typeof g.mapping_environment === 'string' && /^[A-Za-z][A-Za-z0-9_.:-]{0,119}$/.test(g.mapping_environment) ? g.mapping_environment : undefined
  };
}
