const dataset = 'dws.dws_ads_daily';
const fields = ['date', 'channel', 'impressions', 'clicks'];
const metadataTool = 'describe_table';
const queryTools = ['describe_table', 'summarize_ads_daily', 'read_rows'];
const dateRange = /(?<![\d-])(\d{4})(?:\s*年\s*|-)(\d{1,2})(?:\s*月\s*|-)(\d{1,2})\s*(?:日)?\s*(?:至|到|[~～–—]|\s-\s)\s*(?:(\d{4})(?:\s*年\s*|-))?(?:(\d{1,2})(?:\s*月\s*|-))?(\d{1,2})\s*(?:日)?(?![\d-])/gu;
const requestedFields=/^(?:@问数智能体测试\s*)?(?:请|帮我)?\s*(?:核验|核对|检查)\s*`?dws\.dws_ads_daily`?\s*的\s*([^。；;]+?)\s*(?:与|和|及|、)\s*CTR\s*口径[。；;,，]?\s*/iu;
const requestedSummary=/^(?:按渠道(?:汇总|统计)\s*<period>\s*(?:\(?含首尾\)?\s*)?(?:的)?\s*曝光(?:量)?\s*(?:和|及|与|、)\s*点击(?:量)?|<period>\s*按渠道(?:汇总|统计))[，,。；;]?\s*/u;
const requestedSample=/^(?:并|再)?\s*(?:附|给|提供|返回)\s*(?:一|1)\s*条\s*(?:只|仅)(?:含|包含|返回|取)\s*(?:这|上述)?\s*(?:四|4)(?:个字段|个列|列|字段)(?:的)?\s*(?:明细样例|明细|样例)[。；;，,]?\s*/u;
const requestedPresentation=/^(?:请)?(?:使用|用)问数\s*Skills\s*完成[、，,]?\s*(?:并)?调用\s*`?prepare_presentation`?\s*和\s*`?plan_presentation`?\s*生成飞书结构化卡片[。.]?\s*/iu;
const requestedLimit=/^(?:若|如果)某一步缺权[，,]\s*请保持原范围并说明[。.]?\s*/u;

function explicitlyMatchesScope(text, range) {
  const head=requestedFields.exec(text);
  if(!head)return false;
  const listed=head[1].replace(/\s|字段$/gu,'').split(/[、,，]/u).map(value=>value.replace(/量$/u,'')).sort();
  if(JSON.stringify(listed)!==JSON.stringify(['点击','曝光','日期','渠道'].sort()))return false;
  const remainder=text.slice(head[0].length).replace(range,'<period>');
  if(!requestedSummary.test(remainder))return false;
  const afterSummary=remainder.replace(requestedSummary,'');
  return requestedSample.test(afterSummary)&&
    afterSummary.replace(requestedSample,'').replace(requestedPresentation,'').replace(requestedLimit,'').trim()==='';
}

function date(year, month, day) {
  const candidate = year+'-'+month.padStart(2,'0')+'-'+day.padStart(2,'0');
  const time = Date.parse(candidate+'T00:00:00Z');
  return Number.isFinite(time) && new Date(time).toISOString().slice(0,10)===candidate ? candidate : undefined;
}

// Only this explicit compound request can select the host's four-field projection.
export function explicitAdsScope(question) {
  const text=question.normalize('NFKC');
  const tables=new Set([...text.matchAll(/(?<![\w.])([a-z_][a-z0-9_]*\.[a-z_][a-z0-9_]*)(?![\w.])/gi)].map(match=>match[1].toLowerCase()));
  if(tables.size!==1||!tables.has(dataset)||!/(按|各)\s*渠道/u.test(text)||
     !['日期','曝光','点击','字段','汇总'].every(term=>text.includes(term))||
     !/\bCTR\b/iu.test(text)||!/(一|1)\s*条/u.test(text)||!/(明细|样例)/u.test(text)||
     !/(?:只|仅)(?:含|包含|返回|取)\s*(?:这|上述)?\s*(?:四|4)/u.test(text)||
     /仅(?:统计|看|查)|只(?:统计|看|查)|区域\s*[:=]|指定(?:渠道|区域)|(?:渠道|区域)(?:仅|为)|对比|同比|环比|排除|不含|不查|不汇总|不取|不需要|不要(?:查询|查|取)|(?:按|分)(?:地区|区域)|花费|成本|转化|收入|订单|\b(?:google|meta|facebook|reddit|bing)\b/iu.test(text))return;
  const ranges=[...text.matchAll(dateRange)];
  if(ranges.length!==1||!explicitlyMatchesScope(text,ranges[0][0]))return;
  const [,y,m,d,y2,m2,d2]=ranges[0];
  const start_date=date(y,m,d),end_date=date(y2??y,m2??m,d2);
  if(!start_date||!end_date||end_date<start_date||Date.parse(end_date)-Date.parse(start_date)>92*86400000)return;
  return Object.freeze({schema:'dws',table:'dws_ads_daily',start_date,end_date,
    expected:Object.freeze(queryTools),fields:Object.freeze(fields),channelTotals:true,sample:true});
}

export function scopedArgs(scope, name) {
  const {schema,table,start_date,end_date,fields}=scope;
  if(name==='list_authorized_objects')return {};
  if(name===metadataTool)return {schema,table,limit:100,offset:0,sample_rows:0};
  if(name==='summarize_ads_daily')return {start_date,end_date,grain:'period'};
  if(name==='read_rows')return {schema,table,columns:[...fields],limit:1,offset:0};
}

export function withinAdsScope(scope,name,args) {
  const canonical=scopedArgs(scope,name);
  if(!canonical)return null;
  if(name==='list_authorized_objects')return Object.keys(args).length===0 ? canonical : null;
  if(name==='summarize_ads_daily'){
    return args.start_date===scope.start_date&&args.end_date===scope.end_date&&
      (args.grain===undefined||args.grain==='period')&&args.channel===undefined&&
      (args.source_region===undefined||args.source_region==='') ? canonical : null;
  }
  if(args.schema!==scope.schema||args.table!==scope.table||(args.offset??0)!==0)return null;
  if(name===metadataTool)return (args.sample_rows??0)===0 ? canonical : null;
  const sameFields=Array.isArray(args.columns)&&args.columns.length===scope.fields.length&&
    scope.fields.every(field=>args.columns.includes(field));
  const filters=args.filters;
  const onlyRequestedWindow=filters==null||
    Object.keys(filters).length===0||
    (Object.keys(filters).length===1&&typeof filters.date==='string'&&
      /^\d{4}-\d{2}-\d{2}$/.test(filters.date)&&filters.date>=scope.start_date&&filters.date<=scope.end_date);
  return sameFields&&(args.limit??1)===1&&onlyRequestedWindow&&
    (args.order_by==null||args.order_by.length===0) ? canonical : null;
}

export function scopeInstruction(scope) {
  return `【本轮已核定范围】${scope.schema}.${scope.table}；${scope.start_date} 至 ${scope.end_date}（含首尾），候选字段 ${scope.fields.join('、')}。按渠道汇总只传 start_date、end_date，可选 grain=period。read_rows 只传目标表、四列和 limit=1，宿主使用本轮日期范围。list_authorized_objects 只返回该表的目录观察。目录、本体、字段可读性和实际查询各提供不同的证据，网关验证物理列及权限。`;
}

function stable(value){
  if(Array.isArray(value))return value.map(stable);
  if(value&&typeof value==='object'){
    return Object.fromEntries(Object.keys(value).sort().map(key=>[key,stable(value[key])]));
  }
  return value;
}

// One verified Feishu turn owns one ledger. Repeated reads reuse its observation.
export class QueryLedger {
  calls = new Map();

  run(name,args,perform,{canRetry}={}){
    const key=JSON.stringify([name,stable(args)]);
    const previous=this.calls.get(key);
    if(previous&&(!previous.retryable||previous.retry>=1))return {result:previous.result,reused:true,retry:previous.retry};
    const retry=previous?previous.retry+1:0;
    const entry={retry,retryable:false};
    entry.result=Promise.resolve().then(()=>perform(retry)).then(result=>{
      entry.retryable=canRetry?.(result)===true;
      return result;
    });
    this.calls.set(key,entry);
    return {result:entry.result,reused:false};
  }
}

export function retryableGatewayResult(result) {
  return result?.ok===false&&(result.status==='timeout'||
    result.status==='unavailable'&&[502,503,504].includes(result.http_status));
}
