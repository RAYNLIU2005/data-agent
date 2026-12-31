import { lstatSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { bindingFile, privateDir, validateBinding } from './bindings.js';
import { gatewayOrigin, localGatewayOrigin } from '../../packages/connectors/gateway/endpoint.js';

export { gatewayOrigin };
export const metadataEndpoint='https://openmetadata.gl-inet.net/mcp';
const tenantPattern=/^[a-zA-Z0-9_-]{1,128}$/;
const mappingPattern=/^[A-Za-z][A-Za-z0-9_.:-]{0,119}$/;
export const deploymentHome=(home=homedir()) => {
  const dsh=process.env.DSH_HOME ?? join(home,'.dsh');
  if(!isAbsolute(dsh))throw Error('DSH_HOME must be absolute');
  return dsh;
};
export const environmentPath=(dsh,p)=>join(dsh,'data-agent','environments',p.id);
export const template=p=>({schemaVersion:1,analyst:p.id,appId:p.appId,mode:p.binding==='probe'?'test':'production',tenantKey:'',gateway:gatewayOrigin,metadata:metadataEndpoint,dataSource:'data'});
export function validateEnvironment(p,raw){
  const expected=template(p);
  if(!raw||typeof raw!=='object'||Array.isArray(raw))throw Error('Invalid deployment binding: '+p.id);
  const local=p.id==='query-agent-test'&&p.binding==='probe'&&raw.gateway===localGatewayOrigin;
  if(local)expected.gateway=localGatewayOrigin;
  for(const key of Object.keys(raw))if(!Object.hasOwn(expected,key)&&key!=='mappingEnvironment')throw Error('Unexpected binding key '+key);
  for(const [key,value] of Object.entries(expected))if(key!=='tenantKey'&&raw[key]!==value)throw Error('Binding mismatch: '+p.id+'/'+key);
  if(typeof raw.tenantKey!=='string'||!tenantPattern.test(raw.tenantKey))throw Error('Invalid tenantKey: '+p.id);
  if(raw.mappingEnvironment!==undefined&&(typeof raw.mappingEnvironment!=='string'||!mappingPattern.test(raw.mappingEnvironment)))throw Error('Invalid mappingEnvironment: '+p.id);
  return {tenant:raw.tenantKey,gateway:expected.gateway,mappingEnvironment:raw.mappingEnvironment};
}
export function readPrivate(file){
  const stat=lstatSync(file);
  if(!stat.isFile()||stat.uid!==process.getuid()||(stat.mode&0o077)||!stat.size)throw Error('Unsafe or empty private file: '+file);
  return readFileSync(file,'utf8').trim();
}
export function runtimeBinding(p,home=homedir(),dsh=deploymentHome(home)){
  const dir=environmentPath(dsh,p), status=lstatSync(dir,{throwIfNoEntry:false});
  if(status){
    if(!status.isDirectory())throw Error('Invalid environment directory: '+p.id);
    const binding=validateEnvironment(p,JSON.parse(readPrivate(join(dir,'binding.json'))));
    const executionFile=binding.gateway===localGatewayOrigin?'execution-local':'execution';
    return {...binding,source:'managed',appSecret:()=>readPrivate(join(dir,'secrets/feishu')),
      execution:()=>readPrivate(join(dir,'secrets',executionFile)),metadata:()=>readPrivate(join(dir,'secrets/openmetadata'))};
  }
  const probe=p.binding==='probe', base=join(home,probe?privateDir:p.runtime);
  const raw=JSON.parse(readPrivate(join(base,bindingFile(p))));
  const result=validateBinding(p,base,raw);
  return {...result,gateway:gatewayOrigin,source:'legacy',mappingEnvironment:probe&&typeof raw.mapping_environment==='string'&&mappingPattern.test(raw.mapping_environment)?raw.mapping_environment:result.mappingEnvironment,
    appSecret:()=>{if(!probe)return readPrivate(join(base,'secrets/feishu')); if(typeof raw.app_secret!=='string'||!raw.app_secret.trim())throw Error('Missing probe application credential');return raw.app_secret;},
    execution:()=>readPrivate(join(base,probe?'official-gateway-larkgant':'secrets/execution')),
    metadata:()=>readPrivate(join(home,privateDir,'desktop-openmetadata-token'))};
}
