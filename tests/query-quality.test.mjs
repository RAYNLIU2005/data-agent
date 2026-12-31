import test from 'node:test';
import assert from 'node:assert/strict';
import { querySqlArgs } from '../packages/connectors/gateway/query-sql.js';
import { QueryCoveragePlan, wideQuestion } from '../packages/query/query-coverage.js';
import { metricText, cellText } from '../packages/analysis-model/metric-display.js';
import { paragraphs, sqlEvidence } from '../packages/analysis-model/renderers.js';
import { nativeTable, kpiRows, nativeChart } from '../adapters/feishu/native-card.js';

test('reject unbound, skipped, zero and surplus bindings before dispatch', () => {
  for (const [sql, parameters] of [['select $1', []], ['select $2', [1,2]],
    ['select $0', [1]], ['select $1', [1,2]], ['select 1', [1]]]) {
    assert.throws(() => querySqlArgs({sql, parameters}), /SQL_PARAMETER_MISMATCH/);
  }
  assert.throws(() => querySqlArgs({sql:'select 1; select 2'}), /SQL_SINGLE_STATEMENT_REQUIRED/);
  assert.throws(() => querySqlArgs({sql:"select 'oops"}), /SQL_UNCLOSED_LITERAL/);
});

test('preserve parameter order and ignore quoted, escaped and commented tokens', () => {
  const sql = `SELECT $2, '$9'';x', "$8", $tag$; $6$tag$, $$ $7 $$, E'a\\' $3',
    $1, $2, field$9 /* $5 /* ; */ $4 */ FROM ods.orders; -- $8`;
  const args = {sql, parameters:[null, false]};
  assert.deepEqual(querySqlArgs(args), args);
});

test('partial observations and quoted fake sources cannot establish full coverage', () => {
  const plan = new QueryCoveragePlan(wideQuestion('全渠道销售额'));
  plan.observe('list_authorized_objects', {}, {ok:true, items:['a','b'].map(object_name => ({schema:'ods',object_name}))});
  plan.observe('query_sql', {sql:'SELECT $$ FROM ods.b $$ FROM ODS.A /* JOIN ods.b */'},
    {ok:true,business_sql_executed:true,truncated_cells:[[0,0]]});
  const snapshot = plan.snapshot();
  assert.equal(snapshot.coverage, 'not_verified');
  assert.deepEqual(snapshot.review.observed_sql_resources, ['ods.a']);
  assert.equal(snapshot.review.limited_result_seen, true);
  assert.equal(snapshot.review.expected_business_sources, null);
});

test('two decimals in tables and KPI with identifiers, missing values and exact decimals preserved', () => {
  const columns = [{key:'status_code'}, {key:'order_id'}, {key:'qty'}, {unit:'%'}, {unit:'CNY'}, {unit:'次'}];
  const row = [200, '00042', 3, 1.005, '-12345.679', null];
  assert.deepEqual(nativeTable({columns,rows:[row]}).rows[0],
    {c0:'200',c1:'00042',c2:'3.00',c3:'1.01%',c4:'−¥12,345.68',c5:'—'});
  assert.equal(cellText('2026',{key:'year'}),'2026');
  assert.equal(metricText('9007199254740993.555'),'9,007,199,254,740,993.56');
  assert.equal(metricText(-0.001),'0.00');
  assert.match(JSON.stringify(kpiRows([{label:'次数',value:3,unit:'次'}])), /3\.00 次/);
  assert.match(paragraphs({type:'kpis',items:[{label:'次数',value:3,unit:'次'}]})[0],/3\.00 次/);
});

test('formatting leaves chart coordinates and SQL evidence at original precision', () => {
  const spec = {type:'bar', labels:['A','B'], values:[1.23567,2],unit:'次'};
  assert.ok(JSON.stringify(nativeChart(spec)).includes('1.23567'));
  assert.match(sqlEvidence({tool:'query_sql',sql_provenance:'actual_query_sql_tool_call',
    sql:'select $1',sql_parameters:[1.23567]}), /1\.23567/);
});
