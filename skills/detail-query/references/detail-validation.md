# 明细契约
read_rows 通常接受 schema、table、columns、filters（AND 等值或 null）、order_by（升序）、limit、offset；单页最多100行、24列。以 next_offset 和 truncated_cells 为准，未实际注册能力不可假定。缺确定排序时跨页无保证。
宿主已绑定四字段广告日表用例时，按本轮入口提供精确表、列 date/channel/impressions/clicks 与 limit:1，日期由宿主约束；普通 read_rows 不支持任意日期过滤。
明细和聚合的披露边界可能不同，最小投影，不推算全量，不用真实空结果推导无证据的业务指标。
