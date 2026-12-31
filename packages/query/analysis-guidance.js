// Advisory only. Does not extend the grant, change gateway limits or start queries.
export function budgetHint(deadline, now=Date.now()) {
  const seconds = Math.max(0, Math.floor((deadline-now)/1000));
  return {seconds_remaining:seconds,advice:seconds<45?'先交付可核实结论与缺口，停止可选探索。':
    seconds<180?'优先完成会改变核心结论的核验，预留发送时间。':'按证据增益调整计划，无新增信息时收敛。'};
}
export const analysisGuidance = [
  '按用户目标选择最短可信路径，Skills 按需组合。已知可验证的字段映射可直接规划获准查询。用户只要数字时不要额外下钻。',
  '开放分析可自主拆分指标、来源和维度，合并同粒度统计或拆成独立查询，根据结果换路径。先验证问题前提，比较候选解释，优先检验能区分它们的证据。保留反例和无法解释的差额。仅在能改变结论或行动且预算允许时扩展。',
  '可用 analyze_grouped 对齐本轮完整分组结果、检查趋势/异常/相关；按需读 statistical-analysis 与 computational-analysis。派生统计在正文注明方法、样本量、范围、来源和限制。没有合适数据时不强算。工具返回预算为当时估计，不能据此延长授权。'
].join('\n');
