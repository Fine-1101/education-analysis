# B 模块报告：时间回放与提交轨迹（PLAN2 §4）

> 署名：B 组员（姓名、学号待填写）　日期：2026-12-14　分支：`b-web`（基于 `main`）

## 1 本模块做了什么

| PLAN2 任务 | 交付 |
| --- | --- |
| 基于 A 修复去重后的日志，排除未匹配学生，导出网页事件与来源信息 | `scripts/export_b_web.py` → `frontend/public/data/events.json`、`events_meta.json`、`events_daily.json` |
| 按时间、学生、题目查询，提供截至时刻 T 的事件与单人单题序列 | `frontend/src/data/eventIndex.js`：`getEvents(scope)`、`getTrajectory(studentId, titleId, cutoffTime)`、`countUpTo` 等 |
| 时间拖动、播放、暂停、回到开始、终点自动停止 | `frontend/src/components/timeline/Timeline.vue` |
| 第一版按北京时间自然日回放，展示截至该日结束的累计结果 | 时间轴步长 = 北京时间自然日；截止 = 下一日 00:00:00 减 1；`events_daily.json` 日索引 |
| 轨迹保留秒级时间，点击事件显示状态、得分、时间和来源 | `frontend/src/components/trajectory/SubmissionTrajectory.vue` |
| 支持倒退回放，清除未来记录带来的结果 | `getEvents/getTrajectory` 按 `time <= cutoffTime` 截断；时间倒退后指标/轨迹实时重算 |
| 汇总依赖与运行步骤，提供统一数据生成命令 | `scripts/build_web_data.py`；`outputs/b_behaviors/docs/B_MODULE_GUIDE.md`、本报告 |

另外按 PLAN2 §7、§8 接入 A 的工作台：`frontend/src/App.vue`、`frontend/src/state.js` 中新增 `cutoffTime`、`playing`、`selectedEventId`、`trajectoryTarget` 与 `setCutoff/setPlaying/endTransient`。

## 2 数据与口径（与 PLAN2 §13 一致）

- 输入：`outputs/a_students/records_deduplicated.csv`（A 修复班级、九字段去重，231,812 行），原始数据未改动。
- 排除 1 条无法匹配学生表的记录（`44c7cf3881ae07f7fb3eD`，`SubmitRecord-Class10.csv` 第 9 行），与 A 的 `unmatched_students.csv` 一致；审计另存 `outputs/b_behaviors/audit/web_excluded_unmatched.csv`。
- 事件保留 6 条未知状态（乱码 `�������`），标记 `is_unknown_state=true`；B 的 `getEvents` 不做 C 的合法状态过滤，C 的正确率计算另行排除。审计另存 `outputs/b_behaviors/audit/web_unknown_state_records.csv`。
- `events.json` 以紧凑 JSON（无空格）输出，避免额外体积；`events_meta.json` 记录生成时间、源记录 sha256 与审计计数。
- 事件字段：`event_id, student_ID, title_ID, class_name, time, state, score, source_file, source_row, seq`（未知状态另有 `is_unknown_state`）。
  - `source_row = index + 1`（原 CSV 数据行从 1 起），`event_id = "<source_file>:<source_row>"`，只是网页追溯标识，不是原系统唯一提交 ID。
  - `time` 为 Unix 整数秒；显示统一按北京时间（UTC+8 固定偏移）。
- 排序：按 `(time, event_id)` 升序；同秒多条按 `event_id` 稳定排列，UI 标注“同刻”，不伪造真实先后。
- 与 A 对账：`events.json` 231,811 条 = A 指标文件 `matched_records`；学生 1,364、题目 38、学生-题目组合 50,482；班级 15 个。
- 日索引 `events_daily.json`：148 个自然日（2023-08-31 至 2024-01-25），其中 4 天无事件（2024-01-17、18、19、24）仍可播放，表示无新增提交，不代表没有学习。

## 3 交互契约落点（PLAN2 §7、§14）

- **组件**：`Timeline` 的 props（`minTime、maxTime、cutoffTime、playing`，另有 `dayCount`）与 emit（`set-cutoff、set-playing`）按 §14 实现；`SubmissionTrajectory` 的 props（`studentId、titleId、cutoffTime、events`）与 emit（`select-event`）按 §14 实现，`select-event` 只回传事件 ID，不改变工作台时间。
- **分析范围**：`Scope = {studentIds, titleIds, cutoffTime}`，三个条件取交集；`[]` 明确表示空、不表示全部。App 中 `studentIds` 来自 A 的班级+框选，`titleIds` 未聚焦知识点时为全部 38 题，`cutoffTime` 为时间轴当前截止时刻（数值）。
- **时间规则**：全周期用事件最大时间戳（2024-01-25 12:58:46 北京时间，节点 1706158726）；每次拖动/播放步进取当日 23:59:59（下一日 00:00:00 减 1）；时间倒退后未来事件不再参与指标与轨迹。
- **播放/撤销**：播放帧只发 `set-cutoff`（transient），不产生撤销项；一次拖动/一段播放结束时只补一个撤销项；撤销恢复上一用户操作及截止时刻并暂停；重置恢复全周期终点；播放中改变班级/框选/知识点/题目聚焦自动暂停；拖动开始也暂停。
- **轨迹挂载**：只在 `student_ID` 与 `title_ID` 均非空时显示。
- **单题轨迹**：`getTrajectory` 必须同时给出学生与题目，按 `time` 升序、同刻按 `event_id`；`cutoffTime` 为数值才调用（全周期取事件最大时间戳）。

## 4 验收对照（PLAN2 §4）

| 验收项 | 结果 | 依据 |
| --- | --- | --- |
| 截至 T 绝不包含未来事件 | 通过 | `state.test.mjs`：全部 148 日逐日核对 `countUpTo(day.end_time)` 与次日开始前一致；`events_daily.json` 的 `first/last_event_time` 均落在当日范围；`eventIndex.test.mjs` 用统一样例核对 1693526399 为 0 条 |
| 前进再倒退到同一时刻结果一致 | 通过 | `state.test.mjs` 用真实数据前进到终点再倒退到第 10 日，事件 ID 列表一致；`eventIndex.test.mjs` 同样例验证 |
| 全周期行为日志 231,811 条 | 通过 | 导出与测试均断言 231,811；A 的 `matched_records` 231,811 |
| 抽查至少两名学生的两道题，轨迹逐条对应清洗日志 | 通过 | Python 测试抽查 2 名学生多道题与原始去重记录逐条比对（时间、状态、得分、条数）；浏览器测试对 `8b6d1125760bd3939b6e / Question_VgKw8PjY1FR6cm2QI9XW`（5 条）逐条点击核对 event_id、来源文件与行号、Unix 秒、得分；另一名 `63eef37311aaac915a45 / Question_q7OpB2zCMmW9wS8uNt3H` 核对条数与倒退截断 |
| 测试开始前无记录、无新增日期、快速拖动、暂停和终点 | 通过（见 §5 与本报告 §6） | 无事件日期可播放；暂停按钮、改范围自动暂停、终点自动停止均在浏览器测试中断言 |

## 5 测试记录

| 测试 | 命令 | 结果 |
| --- | --- | --- |
| 数据导出（临时构造边界 + 真实数据对账） | `python -m unittest discover -s tests_b -v` | 14 项通过 |
| 索引/统一样例/状态机 | `cd frontend; node --test tests/eventIndex.test.mjs tests/state.test.mjs` | 22 项通过 |
| 生产构建 | `cd frontend; npm run build` | 通过（约 0.5 s；JS 95.7 KB、CSS 5.0 KB） |
| 浏览器交互冒烟（headless Edge） | `node --test tests/browser.b-smoke.mjs`（先 `npm run dev`，`npm install --no-save puppeteer-core`） | 6 项通过，截图 7 张 |
| 性能测量 | `node tests/perf.b.mjs` | 见 §6.2 |

浏览器冒烟覆盖：初始全周期（1,364 人、231,811 次提交、时间轴在终点）；拖动到第 1/10 日与当日累计一致；播放中拖动暂停、改班级自动暂停；播放到终点自动停止且只产生一个撤销项（撤销依次回到播放前、重置、重置前）；单题轨迹逐条对应日志、点击事件查看状态/得分/时间/来源；倒退后轨迹截断；同刻事件标注“同刻”。

截图在 `outputs/b_behaviors/screenshots/`：01 初始全周期、02 回放到第 10 日、03 播放与暂停、04 播放终点与撤销、05 单题轨迹与事件详情、06 倒退后的轨迹截断、07 同刻事件标注。

## 6 数值发现与限制

### 6.1 数据层面的发现（至少两条，均有数值依据）

1. **提交集中在晚间，且存在无事件日期。** 231,811 条事件中，北京时间 22 时最多（26,698 条，11.5%），19–23 时合计 114,581 条（49.4%）；0–6 时仅 5,599 条（2.4%）。148 个自然日中有 4 天无任何提交（2024-01-17、18、19、24），仍可播放但当日新增为 0。
2. **单日峰值与分布不均。** 2023-10-18 单日 4,027 条（占 1.74%），当天首条在 00:00:06；最少的有事件日 2024-01-23 仅 1 条；有事件日均 1,609.8 条。
3. **同秒多条并非罕见。** 按学生-题目组合，86 个组合存在同秒重复提交（涉及 183 条事件）；全日志层面 51,271 个秒级时刻有多条事件（127,994 条，占 55.2%）。因此“同刻”标注与按 `event_id` 的稳定排列是必要的，不能把排序顺序当作真实先后。
4. **未知状态与未匹配记录数量很小但必须显式处理。** 6 条未知状态（乱码）分布在 4 名学生 2 道题：`SubmitRecord-Class8.csv:10139/16421/16459`（学生 1883af270e36a7580332、hpb03ydulnt2b9ffa0j2、ljylby8inwh5b93wkean 对 `Question_x2L7AqbMuTjCwPFy6vNr`，2023-09-09 16:45:57 北京时间）与 `SubmitRecord-Class10.csv:6345/6347/6348`（学生 c681117f7f586fd730bb 对 `Question_UXqN1F7G3Sbldz02vZne`，2023-12-13 19:57–19:59）；1 条未匹配学生。二者都只占总量的 0.0026% 与 0.0004%，但会影响 C/D 的合法状态口径，需要单独审计（已导出）。

### 6.2 性能（详见 `outputs/b_behaviors/perf_b.md`）

- Node 侧：`events.json` 59.5 MB（62,366,457 字节），读取 128 ms、解析 171 ms、建索引 160 ms；全班级全题截至终点 `getEvents` 中位约 40–60 ms，Class1 约 18 ms，单人单题轨迹 < 0.01 ms，`countUpTo` 二分 < 0.01 ms。
- 浏览器侧（headless Edge，本地 dev server）：`events.json` 加载约 252 ms，页面就绪约 0.76 s。
- 对照 PLAN2 “普通选择反馈 500 ms 内”目标，时间轴一帧的 `getEvents` 最坏约为目标的 1/10。

### 6.3 限制与未做

- 事件 ID 仅为来源定位（文件名:数据行），不是原系统唯一提交 ID；同秒顺序不代表真实先后。
- 时间轴第一版只有自然日粒度（秒级时间在事件与轨迹中保留）；未做秒级/小时级回放。
- 未接入 C/D 的业务指标模块：指标区只显示截至当前时刻的提交次数与当日提交数（由 B 的 `getEvents` 计算），得分率/知识地图等历史指标仍需各成员基于本接口实现；本分支不改 A/C/D 的口径与输出。
- 浏览器冒烟测试依赖本机 Edge 与本地 dev server，且需按需安装 `puppeteer-core`（未写入 `package.json`）。
- 快速拖动（连续多帧）已通过“一次拖动只产生一个撤销项”的测试覆盖，但没有做 60fps 级压力测试。

## 7 复现步骤

见 `outputs/b_behaviors/docs/B_MODULE_GUIDE.md`。要点：`python scripts/build_web_data.py` → `cd frontend; npm install; npm run dev`；测试命令见 §5。

## 8 演示片段

1. 打开工作台，初始为全周期（1,364 人、231,811 次提交、时间轴在 2024-01-25）。
2. 选择班级 Class1，拖动时间轴到某日（如 2023-09-06）：指标区“截至当前时刻的提交次数/当日提交”随之更新，当前截止日显示 2023-09-06。
3. 点击“播放”（可选速度档），到终点自动停止；播放中拖动滑块或改班级会自动暂停；播放结束后点“撤销”回到播放前。
4. 在右侧选择学生 `8b6d1125760bd3939b6e` 与题目 `Question_VgKw8PjY1FR6cm2QI9XW`，点“查看轨迹”：5 条尝试按时间升序显示，点击第 5 条看到“完全正确 / 1 分 / 2023-10-26 14:00:50 / SubmitRecord-Class1.csv 第 4630 行（event_id：SubmitRecord-Class1.csv:4630）”。
5. 选择 `1974349ec27d7d67bf08 / Question_fZrP3FJ4ebUogW9V7taS` 并在 2023-09-06 查看：两条 10:54:49 的记录被标注“同刻”。
6. 将时间轴倒退到更早日期，轨迹中未来记录消失；再前进则重新出现。
