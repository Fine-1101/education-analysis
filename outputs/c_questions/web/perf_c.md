# C 模块性能实测（Node 侧）

- 测量日期：2026-12-16
- 运行环境：Node v24.18.0，Windows
- events.json 大小：59.5 MB；事件 231,811 条；题目 38 道

| 项目 | 中位耗时 | 结果校验 |
| --- | ---: | --- |
| JSON.parse 全部事件 | 318 ms | — |
| createEventIndex 构建索引 | 217 ms | — |
| 全班级全题 截至终点：getEvents + calculateQuestionMetrics | 372.9 ms | 有效事件 231,805 / 组合 50,482 |
| 全班级全题 截至 2023-10-18：getEvents + calculateQuestionMetrics | 116.3 ms | 有效事件 91,245 / 组合 22,932 |
| Class1 截至终点：getEvents + calculateQuestionMetrics | 41.3 ms | 有效事件 19,463 / 组合 3,572 |
| Class1 截至 2023-10-18：getEvents + calculateQuestionMetrics | 11.8 ms | 有效事件 4,998 / 组合 1,181 |
| 单人全题 截至终点：getEvents + calculateQuestionMetrics | 0.1 ms | 有效事件 75 / 组合 38 |
| Class1 vs Class2 同题对比（Q01，截至终点） | 61.2 ms | 参与 96 vs 92 |
| Class1 vs Class2 同题对比（Q01，截至 2023-10-18） | 15.7 ms | 参与 71 vs 72 |

说明：每项包含从事件索引取当前 Scope 事件（getEvents）与 C 指标计算（calculateQuestionMetrics / compareQuestionMetrics）的完整同步耗时，不含 Vue 响应式更新与 DOM 渲染；每项重复 3–20 次取中位数。
结论：全班级全题截至终点的完整重算中位约 373 ms（约 23 万条有效事件的过滤/聚合上限场景，仍在普通选择 500 ms 目标内）；拖动到历史日期后事件量减少，约 116 ms；单班约 41 ms，单人在 1 ms 量级；两群体同题对比（含两群体并集事件查询）约 61 ms。注意：拖动时间轴时每个截止帧都会触发一次重算，全班级全周期场景连续拖动会累计 CPU 开销；如后续需要更顺滑，可按截止日缓存指标或限制重算频率（本次交付未加缓存，保持结果实时正确）。
