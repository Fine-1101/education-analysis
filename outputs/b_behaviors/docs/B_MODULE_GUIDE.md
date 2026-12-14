# B 模块运行说明：时间回放与提交轨迹

本文件对应 PLAN2 §4、§8、§13、§14 中 B 的工作。B 的代码都在本分支（`b-web`）上，基于 `main`（含 A、C、D 已合并内容）。

## 1 依赖

- Python 3 与 pandas（`scripts/export_b_web.py` 只用标准库；`tests_b` 用到 pandas）。
- Node.js ≥ 20 与 npm（前端构建与测试）。
- 浏览器交互冒烟测试需要 Edge 或 Chrome，以及 `puppeteer-core`（不写入 `package.json` 与 lock 文件，按需安装：`npm install --no-save puppeteer-core`）。

项目根目录已有的 A 输出 `outputs/a_students/records_deduplicated.csv`（修复班级、九字段去重后 231,812 行）是 B 的必需输入，原样读取，不修改。

## 2 统一数据生成命令（B 维护）

```powershell
python scripts/build_web_data.py              # 生成 B 事件包，并汇总已有成员的网页数据到 data_manifest.json
python scripts/build_web_data.py --with-exports   # 先运行 A/C/D 的导出脚本（存在时），再生成 B
python scripts/build_web_data.py --only-b     # 只生成 B 事件包
```

- 统一入口先检查 `outputs/a_students/records_deduplicated.csv` 是否存在；不存在时给出提示并退出。
- 单独运行 B 导出：`python scripts/export_b_web.py`。
- 输出目录 `frontend/public/data/`：
  - `events.json`：事件数组，231,811 条（按 `(time, event_id)` 升序）；字段见 §4；大小约 62 MB，加载约 1 s（实测见 §7）。
  - `events_meta.json`：统计、范围、来源（源记录 sha256）、状态分布、审计检查。
  - `events_daily.json`：按北京时间自然日的日索引（日期、起止时刻、事件数、首末事件时间），共 148 个自然日、其中 4 天无事件（仍可播放）。
  - `data_manifest.json`：数据清单，记录版本、生成时间、范围、数量、各成员文件是否存在与大小；若测试样例混入正式输出会标记。
- 测试样例 `data/fixtures/workbench_v1.json` 只在 `data/fixtures/`，不进入 `frontend/public/data/`。

## 3 导出脚本口径（`scripts/export_b_web.py`）

输入：`outputs/a_students/records_deduplicated.csv`（+ `data/raw/.../Data_StudentInfo.csv`、`Data_TitleInfo.csv` 做匹配校验）。

1. 排除 `student_ID` 不在学生表中的记录：1 条（`44c7cf3881ae07f7fb3eD`），不自动纠正；另存 `outputs/b_behaviors/audit/web_excluded_unmatched.csv`。
2. 保留全部行为事件，含 6 条未知状态（乱码 `�������`）并加 `is_unknown_state=true`；C 的正确率计算另按有效状态排除，B 不过滤。另存 `outputs/b_behaviors/audit/web_unknown_state_records.csv`。
3. `time` 为 Unix 整数秒（时间戳均为整秒）；`source_file` 来自 A 的 `source_file`，`source_row = index + 1`（原 CSV 数据行从 1 起，不是 `index` 字段）；`event_id = "<source_file>:<source_row>"`，仅作网页追溯标识，不冒充原系统唯一提交 ID。
4. 按 `(time, event_id)` 升序保存，同秒多条按 `event_id` 稳定排列；同时写 `seq` 字段（0 起的排序序号），便于二次排序。UI 对同秒事件标注“同刻”，不伪造先后。
5. 时间按北京时间自然日（UTC+8 固定偏移）；日期截止 = 下一日 00:00:00 的 Unix 秒减 1。
6. 与 A 对账：事件数 231,811 = A 指标文件的 `matched_records`；学生 1,364；题目 38；学生-题目组合 50,482。

## 4 事件字段（与 PLAN2 §13.1 一致）

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `event_id` | string | 来源文件名 + 数据行序号，网页追溯标识 |
| `student_ID` / `title_ID` / `class_name` | string | 完整 ID；`class_name` 为修复后的班级 |
| `time` | number | Unix 整数秒 |
| `state` | string 或 null | 原样保留；空值/乱码视为未知状态 |
| `score` | number | 该次提交得分（整数） |
| `source_file` / `source_row` | string / number | 来源定位（原 CSV 数据行，从 1 起） |
| `seq` | number | 按 `(time, event_id)` 的排序序号 |
| `is_unknown_state` | 可选 boolean | 仅未知状态事件带 `true` |

## 5 前端只读查询接口（`frontend/src/data/eventIndex.js`）

```js
const idx = createEventIndex(events);            // 建立按时间/学生/题目的索引
idx.getEvents({studentIds, titleIds, cutoffTime}); // Scope 三条件交集；[] 表示空，不回退全部；保留未知状态
idx.getTrajectory(studentId, titleId, cutoffTime); // 单人单题，time 升序、同刻按 event_id；必须同时给出学生与题目
idx.countUpTo(cutoffTime); idx.minTime; idx.maxTime; // 二分计数与范围
```

- 同步查询；`cutoffTime` 必须是数值（全周期用事件最大时间戳）。对 Scope 缺字段/类型错误抛 `TypeError`。
- 时间工具：`bjDateOf(time)`、`bjDayStart(date)`、`bjDayEnd(date)`、`bjDatesBetween(a,b)`、`formatBjTime(time)`；不依赖浏览器本地时区。
- 状态显示：`stateLabel(state)`、`isUnknownState(state)`；`KNOWN_STATES` 为官方 12 种状态（`Absolutely_Correct`、`Partially_Correct`、`Absolutely_Error`、`Error1`–`Error9`）。

## 6 前端组件与接入

- `frontend/src/components/timeline/Timeline.vue`：props `minTime、maxTime、cutoffTime、playing`（另有 `dayCount` 显示当日提交数）；emit `set-cutoff(number)、set-playing(boolean)`。
  - 拖动（按北京时间自然日）、播放/暂停、回到开始、上/下一天、跳到终点；速度档 1×（3 秒/天）、2×（1.5 秒/天）、6×（0.5 秒/天）、快进演示（0.05 秒/天）。
  - 播放每帧只发 `set-cutoff`（transient），不产生撤销项；终点自动停止；播放中拖动/外来时间变化自动暂停。
  - 已在终点时点“播放”会先把截止时刻退到第一天结束再开始播放（从开始播放）。
- `frontend/src/components/trajectory/SubmissionTrajectory.vue`：props `studentId、titleId、cutoffTime、events`；emit `select-event(event_id)`。
  - 保留秒级时间，点击事件显示状态（原值 + 中文名）、得分、时间（北京时间 + Unix 秒）、来源（文件与行号、event_id）、班级；同秒事件标注“同刻”，未知状态明确标记。
  - `select-event` 只回传事件 ID 由 A 记录 `selectedEventId`，不改变工作台时间。
- `frontend/src/App.vue` / `frontend/src/state.js`：计划 A 的工作台接入时间轴与轨迹。
  - 共享状态新增 `cutoffTime`（初始为全周期终点 = 事件最大时间戳）、`playing`、`selectedEventId`、`trajectoryTarget`；`setCutoff(t, transient)`、`setPlaying(flag)`、`endTransient()`。
  - 一次拖动/一段播放只产生一个撤销项；撤销恢复截止时刻并暂停；重置恢复全周期终点；播放中改变班级/框选/知识点/题目聚焦会自动暂停。
  - 指标区显示“截至当前时刻的提交次数”和“当日提交”，按当前班级+框选学生集通过 `getEvents` 实时计算（不含未来事件）；得分率等业务指标仍由各成员公式模块提供（本分支没有改动 A 的计算口径）。
  - 轨迹面板在 `trajectoryTarget` 同时有 `student_ID` 与 `title_ID` 时显示；另提供学生/题目选择器用于演示与验收（C 的题目详情可通过 `open-trajectory` 写入同一状态）。

## 7 实测（2026-12-14，本机 Windows，Node 24 / Edge headless）

- `scripts/build_web_data.py`：约 3 s（含 `events.json` 解析）；`events.json` 62.4 MB。
- `events.json` 拉取（headless Edge，本地 dev server）：约 252 ms；页面就绪约 0.76 s；详见 `outputs/b_behaviors/perf_b.md`。
- 拖动一天：`getEvents` 按范围取候选桶并二分截断，全班级截至终点约 40–60 ms，Class1 约 18 ms（Node 侧实测，见 perf_b.md）。

## 8 测试

```powershell
python -m unittest discover -s tests_b -v          # 数据导出（含临时构造的边界用例 + 真实数据对账）
cd frontend
node --test tests/eventIndex.test.mjs tests/state.test.mjs   # 索引、统一样例、状态机
npm run build                                       # 生产构建
node --test tests/browser.b-smoke.mjs               # 浏览器交互冒烟（需先启动 dev server 与安装 puppeteer-core）
```

- 浏览器测试前先启动：`npm run dev`（或 `node node_modules/vite/bin/vite.js --port 5173 --strictPort`），并 `npm install --no-save puppeteer-core`。
- 浏览器测试把 7 张截图写入 `outputs/b_behaviors/screenshots/`。

## 9 已知限制与说明

- `getEvents` 目前按“较小维度取候选桶 + 桶内二分截断”实现；全班级全量事件在截至终点时需对结果排序，Node 侧实测约 40–60 ms（在 500 ms 目标内）。若后续数据量增大导致超过目标，建议由 A 在状态层缓存“截至T的事件”或在导出阶段按日预聚合，不改本接口签名。
- 事件 ID 仅是来源定位（文件名:数据行），不是原系统唯一提交 ID；同秒多条的顺序只是稳定排列，不代表真实先后。
- 轨迹与时间联动：`trajectoryTarget` 保留，事件列表按当前 `cutoffTime` 截断；倒退后未来记录消失，前进后重新出现。
- 浏览器测试依赖本机 Edge 路径；其他环境用 `EDGE_PATH` 指定。
- 未修改原始数据、A 的分析脚本、C/D 的输出；`frontend/package.json` 与 lock 未改动。
