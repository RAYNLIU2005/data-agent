import {modelCapability,observationDescriptor,prepareStructuredModel,resolveStructuredModel} from './analysis-model/presentation-bridge.js';
import { composeReport } from './compose.mjs';
import { createCardDelivery } from './feishu.mjs';
import { scopedFallbackMarkdown } from './presentation-fallback.mjs';
import { explorationNotesSchema, readExplorationNotes, safeScope, taskOutcome, taskTitle, toolEvidence, traceId } from './presentation-status.mjs';

const presentable = new Map([
  ['list_authorized_objects','metadata-query'],
  ['describe_table','metadata-query'],['list_tables','metadata-query'],['read_rows','detail-query'],
  ['query_sql','detail-query'],
  ['summarize_ads_daily','aggregation-query'],['business_ontology','metric-query'],
]);
const excluded = /(?:api[_-]?key|password|secret|credential|token|[\w]+_hash|邮箱|手机号|证件|email|phone|身份证|内部日志)/iu;
const publicNames = new Map([['dws.dws_ads_daily','广告日汇总']]);
import {choices,prepareDescription,planDescription} from './presentation-contract.mjs';
function evidence(call,type='data_source',status='verified') {
  const source=call.audit.provider==='openmetadata'?'OpenMetadata':call.name;
  return {type,title:'本轮查询来源',source,scope:call.scope.resource,status,
    observation_id:call.observation_id,
    ...(call.audit.request_id ? { request_id: call.audit.request_id } : {}) };
}

function receipts(calls) {
  return calls.filter(call=>!call.audit.provider && (call.audit.request_id || call.audit.code)).map(call=>({
    type:'gateway_receipt',title:taskTitle(call.name,call.scope),status:call.audit.code?'unknown':'verified',
    observation_id:call.observation_id,
    execution_status:call.audit.status,request_id:call.audit.request_id,
    code:call.audit.code,http_status:call.audit.http_status,observed_at:call.audit.observed_at,
    unverified_columns:call.audit.unverified_columns,denied_columns:call.audit.denied_columns,
  }));
}

function columnsForRows(value) {
  return Array.isArray(value.columns) && value.columns.every(column=>typeof column==='string') && Array.isArray(value.rows) &&
    value.rows.length<=500 && value.rows.every(row=>Array.isArray(row) && row.length===value.columns.length);
}

// The legacy tool returns trusted additive components. Derived CTR is an upstream query projection.
function summarizeAds(args, value, definition) {
  if (!columnsForRows(value) || value.ok!==true || value.start_date!==args.start_date || value.end_date!==args.end_date ||
      value.grain!==(args.grain??'period')) throw Error('INVALID_AD_SUMMARY');
  const of = name => value.columns.indexOf(name);
  const sumKeys=['impressions','clicks','cost_raw','source_rows','impressions_nonnull','clicks_nonnull','cost_nonnull'];
  if (sumKeys.some(key=>of(key)<0) || ['channel','source_region','currency_raw',...(value.grain==='day'?['date']:[])].some(key=>of(key)<0)) throw Error('INVALID_AD_SUMMARY');
  const usableCTR = definition?.id==='PaidMediaCTR' && /SUM\(clicks\)\s*\/\s*NULLIF\(SUM\(impressions\),\s*0\)/iu.test(definition.formula??'');
  const scope = value.grain==='day'?['date','channel','source_region','currency_raw']:['channel','source_region','currency_raw'];
  const seen=new Set();
  for (const row of value.rows) {
    if (scope.some(k=>typeof row[of(k)]!=='string') || typeof row[of('source_rows')]!=='number' || !Number.isSafeInteger(row[of('source_rows')]) || row[of('source_rows')]<1 ||
      sumKeys.slice(3).some(k=>!Number.isSafeInteger(row[of(k)])||row[of(k)]<0||row[of(k)]>row[of('source_rows')]) ||
      sumKeys.slice(0,3).some(k=>row[of(k)]!==null&&!Number.isFinite(row[of(k)]))) throw Error('INVALID_AD_SUMMARY_ROW');
    const tuple = JSON.stringify(scope.map(k=>row[of(k)]));
    if (seen.has(tuple)) throw Error('DUPLICATE_AD_SUMMARY_ROW');
    seen.add(tuple);
  }
  const columns = [...scope,...sumKeys.slice(0,3),...(usableCTR?['ctr']:[])];
  const rows = value.rows.map(row=>{
    const shown = columns.filter(key=>key!=='ctr').map(key=>row[of(key)]);
    if (!usableCTR) return shown;
    const complete = ['clicks','impressions'].every(key=>row[of(`${key}_nonnull`)]===row[of('source_rows')] && row[of(key)]!==null);
    const rate = complete && row[of('impressions')]>0 ? 100*row[of('clicks')]/row[of('impressions')] : null;
    return [...shown, rate];
  });
  const warnings = ['广告账户当地自然日，起止均包含。整段入库覆盖未由此汇总验证。'];
  if (value.rows.some(row=>sumKeys.slice(0,3).some(key=>row[of(`${key}_nonnull`)]<row[of('source_rows')]))) warnings.push('部分源记录的曝光、点击或花费为空，已知分量的汇总可能不完整。点击量或曝光量缺失的分组无法计算整体点击率。');
  if (usableCTR && value.rows.some(row=>row[of('impressions')]===0)) warnings.push('曝光量为零的分组无法计算点击率。');
  return { result:{aggregation_plan:{dataset:'dws.dws_ads_daily'},periods:[{start_date:value.start_date,end_date:value.end_date}],
    group_by:value.grain==='day'?['date','channel']:['channel'],columns,rows,
    validation:{passed:true}}, warnings };
}

function scopedAds(value, scope, definition) {
  const columns=['channel','source_rows','impressions','clicks','impressions_nonnull','clicks_nonnull'];
  if (!scope.channelTotals || value.projection!=='channel_totals' || !columnsForRows(value) ||
      value.ok!==true || value.grain!=='period' || value.start_date!==scope.start_date || value.end_date!==scope.end_date ||
      JSON.stringify(value.columns)!==JSON.stringify(columns)) throw Error('INVALID_AD_SUMMARY');
  // The private projection is emitted only after the Gateway verifies the four
  // columns, date type and requested range in the same authorized execution.
  const ratio='SUM(CLICKS)/NULLIF(SUM(IMPRESSIONS),0)';
  const expression=typeof definition?.formula==='string'
    ? definition.formula.split(/[，。]/u,1)[0].replace(/\s/gu,'').toUpperCase() : '';
  const declaredCTR = definition?.id==='PaidMediaCTR' && [ratio,`100*${ratio}`,`${ratio}*100`].includes(expression);
  const rateColumn=declaredCTR?'ctr':definition?undefined:'ctr_candidate';
  const unique = new Set();
  const warnings = ['广告账户当地自然日，起止均包含。整段入库覆盖未由此汇总验证。'];
  let missing = false;
  let divideByZero = false;
  const rows = value.rows.map(([channel,sourceRows,impressions,clicks,impressionsNonnull,clicksNonnull])=>{
    if (channel!==null && (typeof channel!=='string' || !channel) || unique.has(channel) || !Number.isSafeInteger(sourceRows) || sourceRows<1 ||
        ![impressionsNonnull,clicksNonnull].every(v=>Number.isSafeInteger(v)&&v>=0&&v<=sourceRows) ||
        ![[impressions,impressionsNonnull],[clicks,clicksNonnull]].every(([v,n])=>n===0 ? v===null : Number.isSafeInteger(v)&&v>=0)) {
      throw Error('INVALID_AD_SUMMARY_ROW');
    }
    unique.add(channel);
    const complete = impressionsNonnull===sourceRows && clicksNonnull===sourceRows;
    missing ||= !complete;
    divideByZero ||= !!rateColumn && complete && impressions===0;
    const row = [channel,impressions,clicks];
    return rateColumn ? [...row, complete && impressions>0 ? 100*(clicks/impressions) : null] : row;
  });
  if (missing) warnings.push('部分源记录缺失曝光或点击。已知分量保留，受影响渠道不计算点击率。');
  if (divideByZero) warnings.push('总曝光为零的渠道未计算点击率。');
  if (declaredCTR && rows.length) warnings.push('点击率以本体声明公式，使用本轮同一渠道的点击、曝光汇总计算。');
  if (rateColumn==='ctr_candidate' && rows.length) warnings.push('候选点击率是推断口径：用本轮同一渠道的点击合计除以曝光合计，企业标准口径仍待核验。');
  if (definition && !declaredCTR) warnings.push('本体口径与本轮已核验的计数公式未对齐，暂不展示点击率。');
  return {result:{aggregation_plan:{dataset:scope.resource},periods:[{start_date:scope.start_date,end_date:scope.end_date}],
    group_by:['channel'],columns:['channel','impressions','clicks',...(rateColumn?[rateColumn]:[])],rows,validation:{passed:true}},warnings};
}

function entryOf(call, index, definition, scope) {
  const {name,args,value,audit} = call;
  const skill_name = presentable.get(name);
  const entry = {skill_name,task_id:`call-${index+1}`,status:'success',result:null,evidence:receipts(call.attempts??[call]),warnings:[],errors:[],unresolved:[],
    task_title:taskTitle(name,scope),execution_status:audit.status,scope:call.scope};
  if (audit.code) {
    return {...entry,status:audit.status==='denied'||audit.status==='blocked'||audit.status==='skipped'?'blocked':'error',
      reason:taskOutcome(name,audit),errors:[{code:audit.code}]};
  }
  if (audit.status==='empty') entry.reason=taskOutcome(name,audit);
  const label = publicNames.get(`${value?.schema}.${value?.table}`);
  const base = {...entry,public_scope:label,evidence:[...entry.evidence,evidence(call)]};
  switch(name) {
    case 'list_authorized_objects': {
      if (!value.items.length) return {...base,status:'partial',
        reason:audit.status==='not_visible'
          ? '本轮授权目录未返回目标表，字段和数据访问状态待核验。'
          : '本轮授权目录未证实目标表可见，目录覆盖不完整。',
        result:{datasets:[],truncated:!!value.truncated}};
      return {...base,title:'授权目录可见性',result:{datasets:[{
        id:scope.resource,public_name:scope.resource,suitability:'unverified',
        purpose:'本轮授权目录返回目标对象，字段和数据读取状态仍待核验。',
      }]}};
    }
    case 'describe_table': {
      if (!Array.isArray(value.items)) throw Error('INVALID_GATEWAY_METADATA');
      const columns=value.items.filter(item=>typeof item.name==='string' && !excluded.test(item.name) &&
        (!scope.fields?.length || scope.fields.includes(item.name))).map(item=>({name:item.name,data_type:item.data_type}));
      const incomplete=scope.fields?.some(field=>!columns.some(column=>column.name===field)) || value.next_offset!=null;
      if (!columns.length) return {...base,status:'error',execution_status:'metadata_unavailable',
        reason:taskOutcome(name,{status:'metadata_unavailable'}),errors:[{code:'METADATA_UNAVAILABLE'}]};
      const isCatalog = audit.provider === 'openmetadata';
      return {...base,title:isCatalog?'OpenMetadata 表结构':'表结构',status:incomplete?'partial':'success',execution_status:incomplete?'partial_success':audit.status,
        ...(isCatalog?{warnings:['结构来自 OpenMetadata 目录。Gateway 的字段可读性和业务数据需单独核验。']}:{}),
        ...(incomplete?{reason:'仅展示已核验的字段，剩余物理字段映射待核验。'}:{}),
        result:{columns,truncated:!!incomplete}};
    }
    case 'list_tables': {
      return {...base,title:'候选数据资产',result:{datasets:value.items.map(item=>({id:`${value.schema}.${item.name}`,
        public_name:publicNames.get(`${value.schema}.${item.name}`),suitability:'unverified'})),truncated:value.next_offset!=null}};
    }
    case 'read_rows': {
      if (!columnsForRows(value)) throw Error('INVALID_GATEWAY_DETAIL');
      if (scope.fields?.length && (value.sample_limit!==1 || value.rows.length>1 ||
          value.start_date!==scope.start_date || value.end_date!==scope.end_date ||
          JSON.stringify(value.columns)!==JSON.stringify(scope.fields))) throw Error('INVALID_SCOPED_SAMPLE');
      const requested=scope.fields?.length ? scope.fields : args.columns;
      const selected=value.columns.map((name,i)=>({name,i})).filter(item=>Array.isArray(requested) && requested.includes(item.name) && !excluded.test(item.name));
      if (value.columns.length!==selected.length) base.warnings.push('卡片只展示本轮明确投影中通过披露检查的字段。');
      if (!selected.length) return {...base,status:'blocked',execution_status:'blocked',
        reason:'未取得可在当前会话展示的明细字段。',errors:[{code:'DETAIL_PROJECTION_REQUIRED'}]};
      const columns=selected.map(item=>item.name);
      return {...base,title:'记录明细',result:{dataset:`${value.schema}.${value.table}`,columns,
        rows:value.rows.map(row=>selected.map(item=>row[item.i])),filters:args.filters,order_by:value.order_by?.filter(key=>columns.includes(key)),
        truncated:value.next_offset!=null||!!value.truncated_cells?.length}};
    }
    case 'query_sql': {
      if (!columnsForRows(value) || value.business_sql_executed!==true) throw Error('INVALID_GATEWAY_DETAIL');
      const selected=value.columns.map((key,index)=>({key,index})).filter(column=>!excluded.test(column.key));
      if (!selected.length) return {...base,status:'blocked',execution_status:'blocked',
        reason:'未取得可在当前会话展示的结果列。',errors:[{code:'DETAIL_PROJECTION_REQUIRED'}]};
      if (selected.length!==value.columns.length) base.warnings.push('卡片只展示通过披露检查的结果列。');
      const truncated=value.truncated===true||!!value.truncated_cells?.length;
      return {...base,title:'SQL 查询结果',status:truncated?'partial':'success',
        result:{columns:selected.map(column=>column.key),rows:value.rows.map(row=>selected.map(column=>row[column.index])),truncated}};
    }
    case 'summarize_ads_daily': {
      const projected=scope.channelTotals ? scopedAds(value,scope,definition) : summarizeAds(args,value,definition);
      return {...base,...projected,status:audit.status==='partial_success' || projected.warnings.some(text=>text.includes('缺失')||text.includes('可能不完整'))?'partial':'success',
        title:scope.channelTotals?'渠道曝光与点击':'广告渠道表现',public_scope:'广告日汇总'};
    }
    case 'business_ontology': {
      // Mapping results feed AnalysisResult semantic evidence, not a standalone metric card.
      if(args.mode==='resolve_mapping')return;
      const n=value.node;
      if (!n && Array.isArray(value.items) && args.mode==='search') {
        return {...base,skill_name:'metadata-query',title:'匹配的业务资产',result:{datasets:value.items.map(item=>({id:item.id,public_name:item.name,suitability:'unverified'})),truncated:value.next_offset!=null},
          evidence:[evidence(call,'business_definition','declared')]};
      }
      if (!n) return;
      const isMetric=['metrics','derived_metrics'].includes(n.kind) || typeof n.formula==='string' && !!n.formula;
      if (isMetric) return {...base,title:'指标定义',result:{metrics:[{id:n.id,name:n.name,definition:n.description??n.scope,
        formula:n.formula,grain:n.grain,unit:n.unit,time:n.time,dimensions:n.dimensions,rules:n.null_policy??n.limits,
        definition_status:'declared',mapping_status:'unknown',
        public_definition_source:`企业本体 ${value.version}`}],},evidence:[evidence(call,'metric_definition','declared')]};
      if (n.kind!=='aggregates') return;
      const connected=(value.relations?.items??value.items??[]).filter(item=>item.neighbor?.kind==='aggregates');
      return {...base,skill_name:'metadata-query',title:'业务对象',result:{semantic_objects:[{id:n.id,name:n.name,definition:n.description,status:'declared'},
        ...connected.map(item=>({...item.neighbor,status:'declared'}))],relations:connected.map(item=>({source_id:item.src,target_id:item.dst,
        type:item.type??item.relation??item.kind,label:item.label??item.relation,cardinality:item.cardinality,status:'declared'}))},evidence:[evidence(call,'business_relation','declared')]};
    }
    default:return;
  }
}

export function createPresentationRuntime({loadPresentation,delivery=createCardDelivery(),scopeTTL=10*60_000,clock=Date.now,discloseEvidence}) {
  const states=new Map();
  function begin(id, turn, facts) {
    if (!id || !Number.isInteger(turn) || !facts?.id || typeof facts.question!=='string') return;
    for (const [key,state] of states) if (clock()-state.at>scopeTTL) states.delete(key);
    if (states.size>=128 && !states.has(id)) states.delete(states.keys().next().value);
    if (states.get(id)?.turn===turn) return;
    const provided=facts.taskScope??{};
    const scope={...safeScope(provided),channelTotals:provided.channelTotals===true,
      expected:[...new Set(Array.isArray(provided.expected)?provided.expected.filter(name=>presentable.has(name)):[])]};
    states.set(id,{turn,mid:facts.id,question:facts.question,trace:traceId(facts.requestId),chartEvidence:facts.chartEvidence,scope,at:clock(),calls:[],bytes:0,revision:0});
  }
  function stateFor(id,turn) {
    const state=states.get(id);
    return state && state.turn===turn && clock()-state.at<=scopeTTL ? state : undefined;
  }
  function capture(id, turn, name, args, value, error) {
    const state=stateFor(id,turn);
    if (!state || !presentable.has(name)) return;
    if (name==='query_sql' && !state.scope.resource && !error && value?.ok===true && value.business_sql_executed===true) {
      state.hasUnscopedSql=true;
    }
    args??={};
    const targeted=name==='list_authorized_objects';
    // The unscoped catalog stays in the agent's authorized exploration path.
    // Do not start rendering its potentially unrelated objects in user cards.
    if (targeted && !state.scope.resource) return;
    const scope=targeted?state.scope:safeScope(args,name==='summarize_ads_daily');
    if (state.scope.resource && name!=='business_ontology' && scope.resource!==state.scope.resource) return;
    if (state.scope.start_date && name==='summarize_ads_daily' &&
        (scope.start_date!==state.scope.start_date || scope.end_date!==state.scope.end_date)) return;
    state.intent=undefined;
    state.model=undefined;
    state.revision++;
    if (state.calls.length>=20) { state.truncated=true; return; }
    if (targeted && !error && value?.ok!==false && !(value?.discovery_scope==='requested_object' &&
        value.ok===true && value.stage==='discovery' && value.http_status===200 &&
        value.resource===scope.resource && Array.isArray(value.items) && value.items.length<=1 &&
        value.object_count===value.items.length && value.items.every(item=>item?.schema===scope.schema && item.object_name===scope.table) &&
        (value.items.length===1 ? value.status==='success' && value.truncated===false :
          value.status===(value.truncated===true?'partial_success':'not_visible')))) {
      error=Error('INVALID_SCOPED_CATALOG_RESULT');
    }
    const audit=toolEvidence(name,value,error,new Date(clock()).toISOString());
    const requested=state.scope.fields??scope.fields??[];
    const requestedOnly=columns=>Array.isArray(columns) ?
      [...new Set(columns.filter(column=>requested.includes(column)))].slice(0,24) : undefined;
    audit.unverified_columns=requestedOnly(value?.unverified_columns);
    if (audit.status==='denied') audit.denied_columns=requestedOnly(value?.denied_columns);
    const observation_id=`o${state.calls.length+1}`;
    const body=JSON.stringify({name,args,scope,audit,observation_id,value:audit.code?undefined:value});
    if (state.bytes+Buffer.byteLength(body)>600_000) { state.truncated=true; return; }
    state.calls.push(JSON.parse(body));
    state.bytes+=Buffer.byteLength(body);
  }
  function definitions(requireLive, record) {
    const tool = (name,description,parameters,handle) => ({name,description,parameters,host:'independent',
      output:{schema:{type:'string'},render:(_args,value)=>[{type:'text',text:value}]},execute:async(args,exec)=>{
        const {id,turn,signal}=requireLive(exec);
        signal.throwIfAborted();
        const state=stateFor(id,turn);
        if (!state) throw Error('NO_BOUND_PRESENTATION_TURN');
        const started=Date.now();
        let result;
        try{result=await handle(state,args,exec,signal);}catch(error){
          record({tool:name,session:id,turn,message_id:state.mid,status:'rejected',code:error.message,started});
          throw error;
        }
        signal.throwIfAborted();
        if (stateFor(id,turn)!==state) throw Error('NO_BOUND_PRESENTATION_TURN');
        record({tool:name,session:id,turn,message_id:state.mid,status:'accepted',results:state.calls.length,started});
        return JSON.stringify(result);
      }});
    return [tool('prepare_presentation',prepareDescription,{type:'object',additionalProperties:false,properties:{}},async(state,args,exec,signal)=>{
      if (!args || Object.keys(args).length) throw Error('INVALID_PRESENTATION_ARGUMENTS');
      state.loading??=Promise.resolve().then(()=>loadPresentation(exec.agent,signal)).catch(error=>{state.loading=undefined; throw error;});
      const loaded=await state.loading;
      signal.throwIfAborted();
      state.prepared=true;
      state.preparedRevision=state.revision;
      state.preparedObservations=new Set(state.calls.map(call=>call.observation_id));
      return {...loaded,observations:state.calls.map(call=>observationDescriptor(call,state.chartEvidence)),analysis_model:modelCapability(state)};
    }),
      tool('plan_presentation',planDescription,choices,(state,args)=>{
        if (!state.prepared || state.preparedRevision!==state.revision || !state.preparedObservations || state.calls.some(call=>!state.preparedObservations.has(call.observation_id)) || !args || typeof args!=='object' || Array.isArray(args)) throw Error('INVALID_PRESENTATION_INTENT');
        state.model=undefined;
        const {exploration_notes:notes,analysis_model:draft,...options}=args;
        if (Object.entries(options).some(([key,value])=>!choices.properties[key]?.enum?.includes(value))) throw Error('INVALID_PRESENTATION_INTENT');
        const exploration=notes===undefined?[]:readExplorationNotes(notes,state.preparedObservations,state.question);
        if (!state.calls.length && !exploration.length) throw Error('INVALID_PRESENTATION_INTENT');
        if(draft!==undefined){
          if(exploration.length)throw Error('STRUCTURED_MODEL_USE_LIMITATIONS_NOT_EXPLORATION');
          state.model=prepareStructuredModel(state,draft,{...options,onChartDecision:decision=>record({tool:'chart_plan',
            message_id:state.mid,turn:state.turn,...decision})},clock());
        }
        state.intent={...options,exploration_notes:exploration};
        return {accepted:true,results:state.calls.length,...(state.model?{analysis_model:{id:state.model.analysis.id,report_components:state.model.report.components.map(c=>c.type),marker:'[[analysis-report]]',persistence:'not_saved',chart_count:state.model.report.components.filter(c=>c.type==='chart').length}}:{})};
      })];
  }
  function entriesFor(state) {
    const definition=state.calls.findLast(call=>call.name==='business_ontology' && call.value?.node?.id==='PaidMediaCTR')?.value.node;
    const successful=state.calls.filter(call=>!call.audit.code && call.value);
    const grouped = new Map();
    const exactKey = call => JSON.stringify([call.name,call.args]);
    const successfulKeys = new Set(successful.map(exactKey));
    const keyFor = call => {
      if (state.scope.expected.includes(call.name) && call.name!=='business_ontology') {
        return JSON.stringify([call.name,call.scope.resource]);
      }
      return JSON.stringify([call.name,call.args,successfulKeys.has(exactKey(call))?'':call.audit.code ?? '']);
    };
    for (const call of state.calls) {
      if (call.name==='business_ontology' && call.args.mode==='search' && successful.some(good=>good.name===call.name&&good.value.node?.id===call.args.query)) continue;
      const key = keyFor(call);
      const prior = grouped.get(key);
      if (!prior) grouped.set(key,{...call,attempts:[call]});
      else {
        prior.attempts.push(call);
        if (prior.audit.code || !call.audit.code) grouped.set(key,{...call,attempts:prior.attempts});
      }
    }
    for (const name of state.scope.expected) {
      if ([...grouped.values()].some(call=>call.name===name)) continue;
      grouped.set(`skipped:${name}`,{name,args:{},scope:state.scope,
        audit:{status:'skipped',code:'DEPENDENCY_NOT_RUN'}});
    }
    const entries=[...grouped.values()].slice(0,23).map((call,i)=>{
      try { return entryOf(call,i,definition,state.scope); }
      catch {return {skill_name:presentable.get(call.name),task_id:`call-${i+1}`,status:'error',execution_status:'failed',task_title:taskTitle(call.name,state.scope),
        scope:call.scope,result:null,evidence:receipts(call.attempts??[call]),errors:[{code:'VALIDATION_FAILED'}]};}
    }).filter(Boolean);
    if (!entries.length) return entries;
    if (state.truncated) entries.push({skill_name:entries[0].skill_name,task_id:'capacity',status:'error',execution_status:'failed',
      task_title:'结果整理',result:null,reason:'部分工具结果超过展示宿主的接收上限。'});
    return entries;
  }
  function fallbackMarkdown(id,turn,mid) {
    const state=stateFor(id,turn);
    if (!state || state.mid!==mid || !state.scope.resource || !state.scope.expected.length || !state.calls.length) return undefined;
    return scopedFallbackMarkdown(state.scope,entriesFor(state),state.intent?.exploration_notes);
  }
  function prefersAgentAnswer(id,turn,mid) {
    const state=stateFor(id,turn);
    // Ordinary answers must not be overwritten by an intermediate tool-results report.
    // The explicit legacy four-field contract still uses its scoped composer/fallback.
    return Boolean(state && state.mid===mid && !state.scope.resource);
  }
  function sqlEvidence(id,turn,mid) {
    const state=stateFor(id,turn);
    if(!state||state.mid!==mid)return '';
    const rows=state.calls.filter(c=>c.name==='query_sql'&&c.audit?.status==='success'&&!c.audit?.code&&c.value?.ok===true&&c.value?.business_sql_executed===true&&typeof c.args?.sql==='string');
    if(!rows.length)return '';
    const fence=sql=>sql.includes('```')?'````sql\n'+sql+'\n````':'```sql\n'+sql+'\n```';
    const safe=v=>typeof v==='string'&&/api[_-]?key|password|secret|credential|token|email|phone|手机号|邮箱|身份证/i.test(v)?'[REDACTED]':v;
    return '\n\n## 数据来源与复核 SQL\n\n'+rows.map(c=>fence(c.args.sql+(Array.isArray(c.args.parameters)&&c.args.parameters.length?('\n\n-- parameters: '+JSON.stringify(c.args.parameters.map(safe))):''))).join('\n\n');
  }
  function finish(id,turn,mid) {
    const state=stateFor(id,turn);
    if (!state || state.mid!==mid) return;
    states.delete(id);
    if (!state.intent) return;
    const entries=entriesFor(state);
    const exploration=state.intent.exploration_notes;
    if (!entries.length && !exploration.length) return;
    const blockedData = entries.some(entry=>entry.status==='blocked' && entry.errors?.some(error=>['OBJECT_NOT_GRANTED','PERMISSION_DENIED'].includes(error.code)));
    const byTask = { 'detail-query':'detail_query', 'aggregation-query':'aggregation_query', 'metadata-query':'metadata_discovery', 'metric-query':'metric_query' };
    const canonical = [...new Set(entries.map(entry=>byTask[entry.skill_name]))];
    const requested=state.intent?.intent;
    const hints = requested && (canonical.includes(requested) || requested==='structure_query' && canonical.includes('metadata_discovery') || blockedData)
      ? [requested,...canonical] : canonical;
    const operation=state.intent?.operation;
    return composeReport({task:{task_id:state.mid,request_id:state.trace,user_query:state.question,scope:state.scope,
      title:canonical.includes('aggregation_query')?'统计分析':canonical.includes('detail_query')?'查询明细':'问数结果',
      intent:hints,operations:operation?[operation]:[],depth:state.intent?.depth??'auto'},results:entries,exploration,
      ...(discloseEvidence ? {discloseEvidence:descriptor=>discloseEvidence(id,turn,mid,descriptor)} : {})});
  }
  function drop(id,turn) {
    if (turn===undefined || states.get(id)?.turn===turn) states.delete(id);
  }
  return { begin,capture,definitions,finish,fallbackMarkdown,prefersAgentAnswer,sqlEvidence,drop,publish:delivery.publish,structuredReport(id,turn,mid,final,charts,requested){const state=stateFor(id,turn);return resolveStructuredModel(state?.mid===mid?state:undefined,final,charts,requested)} };
}
