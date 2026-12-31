import { analysisGuidance } from '../../packages/query/analysis-guidance.js';
import { sourceInstruction } from '../../packages/query/source-continuity.js';
import { scopedPlan } from '../../packages/evidence/evidence.js';
import { scopeInstruction } from '../../domains/marketing/ads-scope.js';
import { key } from './conversation.js';
export function buildRequestContent({
  r,
  marketContext,
  calendar,
  csvIntent,
  analysisCsv,
  csvAgent,
  taskScope,
  sourceContinuity,
  rec,
  facts,
  chartReady,
  requestedKpis,
  requestedPie,
  m,
  ctx
}) {
  const content = [{
    type: 'text',
    text: r.text
  }, ...(marketContext ? [{
    type: 'text',
    text: marketContext
  }] : []), {
    type: 'text',
    text: (facts.scheduled?'【按任务计划时点计算的业务日历】\n':'【本轮业务日历，由宿主按飞书消息时间计算】\n') + calendar
  }];
  if (csvIntent || analysisCsv) content.push({
    type: 'text',
    text: csvAgent.prompt + ' 加载说明请调用 skill({name:"csv-export"})，不传 reference。'
  });
  if (!taskScope && (!csvIntent || analysisCsv)) content.push({
    type: 'text',
    text: analysisGuidance + '\n【本轮问数选源与失败诊断】\n' + sourceInstruction(sourceContinuity.hints(rec.sessionId, facts)) +
      '\n按需核对指标定义、时间字段与时区、统计粒度、去重键、范围和单位。参数从 $1 连续编号并按序绑定，时间戳用左闭右开；核验 JOIN 基数、空值、分母和汇总。按 sql_profile 选择语法，422 先定位再改写。正文指标保留两位小数，原始回执、图表绑定和标识符保持原值。'
  });
  if (facts.coverage.enabled) content.push({
    type: 'text',
    text: '【本轮范围覆盖】全范围或多资产问题应优先按独立业务事实及站点拆分；每个目录/物理候选的 query_coverage 是当轮真实工具观察，不是业务覆盖证明。尝试合理不同业务概念及事实来源（身份、注册、历史状态、事件等），检查获准资产；对独立可计算单元实际执行，无法执行的说明具体证据。首屏明确已覆盖和未核实范围。没有完整业务清单、时间覆盖或必要的跨源去重依据时只能报告已证局部，禁止外推。一次空检索、一个受限结果或非正式代理指标不能终止其他关键单元。'
  });
  if (chartReady) content.push({
    type: 'text',
    text: '【飞书展示】单指标或多个不同单位的总量优先用指标数字。比较、构成和趋势自主选图。复杂分析可按表达需要用 prepare_presentation → plan_presentation 提交 analysis_model 并用 [[analysis-report]] 交付，复用已查数据。分组结果有同一指标的两列条件 SUM 时，chart 使用 type=bar、value_column=本期列、comparison_column=基期列；view=comparison 生成分组柱图，view=change 生成正负贡献图。条件聚合形式 SUM(CASE WHEN 日期列 >= $1 AND 日期列 < $2 THEN 原指标 ELSE 0 END)，结束参数为不含的下期起点，两个期间不重叠；实查日期覆盖。KPI 用 cell 与 baseline 引用本期和基期，列声明相同单位，变化和变化率由宿主计算。表格可用 primary_columns 选择最多四个主要列，其他列保留在明细。时间序列选 line，引用已查完整序列，未结束月份交由展示层标记；证明分类互斥、完整后可选 pie。单值以数字和口径为主，按需补充影响判断的异常或限制。金额币种来自可核验的物理字段，SQL 字面量无法证明。KPI 不重复声明已由宿主计算的变化量和变化率。依用户偏好自由组合正文、卡片、表和图。突出结论及关键限制，区分算术贡献与因果假设，保留可复核证据。图表验证失败仍保留业务结果，不因展示再次查询。普通正文可用 dsh-chart，source 填写原查询返回的 request_id、label_column 和 value_column，标签与数值须来自同一回执。'
  });
  if (requestedKpis) content.push({
    type: 'text',
    text: '【本轮要求数值指标卡】取证完成后调用 prepare_presentation 和 plan_presentation，使用 analysis_model.kpis 引用本轮核实的数字。可比时用 cell 与 baseline 分别引用本期和基期。某项指标口径未核实或没有可用数据时，仍提交其余已核实指标，在正文说明缺项及原因。有效指标卡会由宿主附在正常正文前。'
  });
  if (requestedPie) content.push({
    type: 'text',
    text: '【本轮要求原生环形图】在本轮已核验的完整构成数据上提交 type=pie，数量单位用单、笔或次，view 与 comparison_column 传 null。最终可以写正常正文，宿主会附上展示计划中已通过证据校验的环形图。'
  });
  if (taskScope) content.push({
    type: 'text',
    text: scopeInstruction(taskScope)
  });else if (!facts.scheduled) {
    const hint = scopedPlan(r.text, r.scope, m, ctx.im.history, messageKey => ctx.im.sessions.deliveredTo(key(r), messageKey) === rec.sessionId);
    if (hint?.name === 'describe_table' && /^(?:再|继续|已开|已经|权限已)/u.test(r.text)) {
      content.push({
        type: 'text',
        text: `【同一私聊的前序查询线索】${hint.args.schema}.${hint.args.table}。仅在符合本轮意图时沿用对象，并用本轮工具重新核验。`
      });
    }
  }
  return content;
}
