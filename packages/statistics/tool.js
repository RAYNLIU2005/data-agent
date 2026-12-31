import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { rendererPython } from '../presentation/python.js';
import { chartNumber, isGroupedObservation } from '../evidence/chart-binding.js';

const worker = fileURLToPath(new URL('./worker.py', import.meta.url));
const operations = ['summary','outliers','correlation','change','trend'];
const label = {type:'string',minLength:1,maxLength:128};
const source = {
  type:'object', additionalProperties:false, required:['request_id','key','value'],
  properties:{request_id:{type:'string',pattern:'^[a-f0-9]{32}$'}, key:label, value:label}
};
const cache = new WeakMap();
export function rememberGrouped(facts, result) {
  if (facts.taskScope || !isGroupedObservation(result)) return;
  const receipts = cache.get(facts) ?? new Map();
  if (receipts.size >= 32) receipts.delete(receipts.keys().next().value);
  const {columns,rows}=result;
  receipts.set(result.request_id, structuredClone({columns,rows}));
  cache.set(facts, receipts);
}
const reject = code => { throw Error(code); };
function series(facts, ref) {
  if (!ref || Object.keys(ref).some(k=>!Object.hasOwn(source.properties,k)) ||
      !['key','value','request_id'].every(k=>typeof ref[k]==='string')) reject('INVALID_SOURCE');
  const table = cache.get(facts)?.get(ref.request_id);
  if (!table) reject('CURRENT_COMPLETE_GROUPED_RESULT_REQUIRED');
  const k=table.columns.indexOf(ref.key), v=table.columns.indexOf(ref.value);
  if (k<0 || v<0 || k===v) reject('INVALID_COLUMNS');
  const rows=new Map();
  for (const [index,row] of table.rows.entries()) {
    const key=row[k], value=chartNumber(row[v]);
    if (!(typeof key==='string' && key.trim() || Number.isSafeInteger(key)) || rows.has(key)) reject('UNIQUE_KEYS_REQUIRED');
    if (value===undefined) reject('NUMERIC_VALUES_REQUIRED');
    rows.set(key,{index,value});
  }
  return rows;
}
function prepare(facts, input) {
  if (facts.taskScope) reject('BUSINESS_SCOPE_MISMATCH');
  if (!input || !operations.includes(input.operation) || Object.keys(input).some(k=>!['operation','x','y','lag_days'].includes(k))) reject('INVALID_OPERATION');
  const {operation,lag_days:lag=0}=input;
  if (!Number.isInteger(lag) || lag<0 || lag>90 || (lag && operation!=='correlation')) reject('INVALID_LAG');
  const paired=['correlation','change'].includes(operation);
  if (paired !== (input.y!==undefined)) reject('CHECK_SECOND_SERIES');
  const x=series(facts,input.x), y=paired ? series(facts,input.y) : null;
  const keys=[...x.keys()];
  if (y && (y.size!==x.size || keys.some(k=>!y.has(k)))) reject('KEY_SETS_DIFFER');
  if (lag || operation==='trend') {
    if (!keys.every(k=>typeof k==='string' && /^\d{4}-\d{2}-\d{2}$/.test(k) &&
        Number.isFinite(Date.parse(k)) && new Date(k).toISOString().startsWith(k))) reject('ISO_DATES_REQUIRED');
    keys.sort();
    if (keys.some((k,i)=>i && Date.parse(k)-Date.parse(keys[i-1])!==86400000)) reject('DAILY_GAP');
  }
  const project=(rows,field)=>rows ? keys.map(k=>rows.get(k)[field]) : [];
  return {
    payload:{operation,lag,x:project(x,'value'),y:project(y,'value')},
    evidence:{operation,x:input.x,y:input.y,x_rows:project(x,'index'),y_rows:project(y,'index'),lag_days:lag}
  };
}
function run(payload, signal, timeout, python) {
  return new Promise((resolve,rejectPromise)=>{
    const child=execFile(python,['-I','-S','-B',worker],{
      env:{},cwd:'/',signal,timeout,maxBuffer:32768,killSignal:'SIGKILL'
    },(err,out)=>{
      if (err) return rejectPromise(Error('STATISTICS_WORKER_UNAVAILABLE'));
      try { resolve(JSON.parse(out)); } catch { rejectPromise(Error('STATISTICS_OUTPUT_INVALID')); }
    });
    child.stdin?.on('error',()=>{}).end(JSON.stringify(payload));
  });
}
const running=new WeakSet();
export function statisticsTool(contextFor,audit,python=rendererPython()) {
  return {
    name:'analyze_grouped',host:'independent',
    description:'按需对本轮完整 grouped 回执做统计。x 指定分组键 key 和数值列 value。summary 描述统计，outliers 异常候选，trend 连续日期趋势与回测。change 按相同唯一键算可加指标 y 本期减 x 基期，correlation 计算相关，正 lag_days 比较 x 当日与 y 以后。引用返回的零基行号及源回执，严禁将派生值冒充直接查询或因果。仅分析返回分组，需另核业务覆盖、单位和可比性。',
    parameters:{type:'object',additionalProperties:false,required:['operation','x'],properties:{
      operation:{type:'string',enum:operations},x:source,y:source,lag_days:{type:'integer',minimum:0,maximum:90}
    }},
    output:{schema:{type:'string'},render:(_args,text)=>[{type:'text',text}]},
    async execute(input,exec) {
      const {facts,signal,deadline,turn}=contextFor(exec);
      signal.throwIfAborted();
      const remaining=deadline-Date.now();
      if (!(remaining>0)) reject('FEISHU_EVENT_EXPIRED');
      if (running.has(facts)) return JSON.stringify({status:'busy'});
      running.add(facts);
      let status='unavailable';
      try {
        const {payload,evidence}=prepare(facts,input);
        const result=await run(payload,signal,Math.min(4000,remaining),python);
        if (result.error) reject(result.error);
        status='derived';
        return JSON.stringify({status,evidence,result,coverage:'returned_groups_only'});
      } catch(error) {
        return JSON.stringify({status,code:/^[A-Z_]{3,60}$/.test(error.message)?error.message:'COMPUTATION_FAILED'});
      } finally {
        running.delete(facts);
        audit(facts.requestId,{stage:'statistics',tool_name:'analyze_grouped',turn,status});
        signal.throwIfAborted();
        if (Date.now()>=deadline) reject('FEISHU_EVENT_EXPIRED');
      }
    }
  };
}
