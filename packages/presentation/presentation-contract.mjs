import { analysisDraftSchema } from '../contracts/contracts.js';
import { explorationNotesSchema } from './presentation-status.mjs';
export const intents = ['structure_query', 'metadata_discovery', 'metric_query', 'detail_query', 'aggregation_query', 'relational_analysis', 'process_analysis', 'diagnostic_analysis', 'scenario_analysis', 'decision_analysis'];
export const operations = ['comparison', 'trend', 'ranking', 'anomaly', 'distribution', 'correlation', 'composition', 'cross_domain', 'funnel', 'cohort', 'contribution', 'decision'];
export const choices = {
  type: 'object',
  additionalProperties: false,
  properties: {
    intent: {
      type: 'string',
      enum: intents
    },
    operation: {
      type: 'string',
      enum: operations
    },
    depth: {
      type: 'string',
      enum: ['auto', 'brief', 'full']
    },
    exploration_notes: explorationNotesSchema,
    analysis_model: analysisDraftSchema
  }
};
export const prepareDescription = '检查本轮结果并加载展示 Skill；按需调用 plan_presentation 选择表达，不是取数或送达。';
export const planDescription = '根据本轮观测选择展示意图、操作和深度；引用 prepare 的观察编号记录推断/假设/未知/冲突。普通任务以 Agent 最终正文为主。可选 analysis_model 提交统一模型草案（真实行列从观察绑定，不输入数据值）；同一调用只能选 analysis_model 或 exploration_notes，其限制统一填写 analysis_model.limitations。scope.time_window 必须为包含时区偏移的完整 ISO 时间（非日期字符串）。如果因这些参数错误被拒，修正后可重试 plan，无需重复查询。宿主确认后按 marker 可选结构化报告。accepted 不代表渲染、持久化或送达。';
