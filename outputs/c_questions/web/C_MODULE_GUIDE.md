# C 模块运行说明：题目交互与结果比较

本文件对应 DEVELOPMENT_PLAN §5、§13、§14 中 C 的工作。C 的代码都在本分支（`c-web`）上，基于 `b-web`（含 A 工作台骨架与 B 时间回放/轨迹；主线 `main` 含 A/C/D 的分析产物与 C 既有产出）。

## 1 依赖

- Python 3（`scripts/export_c_web.py`、`scripts/verify_c_web.py` 只用标准库，无需 pandas）。
- Node.js ≥ 20 与 npm（前端构建与测试）。
- 浏览器交互冒烟测试需要 Edge 或 Chrome，以及 `puppeteer-core`（不写入 `package.json` 与锁文件，按需安装：`npm install --no-save puppeteer-core`）。

根目录已有的输入文件（只读，不改写原始数据）：

- `outputs/a_students/records_deduplicated.csv`（A 修复班级、九字段去重后 231,812 行；`verify_c_web.py` 复算用）。
- `outputs/c_questions/intermediate/每题唯一分值表.csv`（38 道唯一题目的满分）。
- `outputs/c_questions/intermediate/题目知识点关系表.csv`（44 行关系）。
- `outputs/c_questions/tables/候选异常题清单.csv`（8 道候选需复核题目）。
- `outputs/c_questions/audit/question_analysis_metrics.json`（C 全周期汇总，仅作参考展示与校验）。
- `outputs/c_questions/audit/题目指标表.csv` 与 `intermediate/学生题目作答汇总.csv`（`verify_c_web.py` 对账用）。

## 2 数据生成命令

在项目根目录执行：

```powershell
python scripts/export_c_web.py                 # 只导出 C 网页静态题目数据
python scripts/verify_c_web.py                 # Python 独立复算 C 口径并生成验收基准
python scripts/build_web_data.py --with-exports  # 统一入口：依次运行 A/C/D(若存在)/B 导出并刷新 data_manifest.json
```

- `scripts/export_c_web.py` 输出（`frontend/public/data/`）：
  - `c_questions.json`（19,783 字节）：题目元数据、短编号、知识点关系、候选需复核标记、全周期参考汇总。
  - `question_knowledge.json`（9,224 字节）：87 条题目-知识点关系（主关系 43 + 子关系 44），按 `(title_ID, knowledge_id)` 排序。
- `scripts/build_web_data.py` 会在 `data_manifest.json` 中记录 C 两个文件的大小、`records`（38）与 sha256 前 16 位，以及 export 日志（C ok）。
- `scripts/verify_c_web.py` 输出 `outputs/c_questions/web/verify_expected.json`（Node 验收测试的期望值，覆盖全周期全部/Class1/Class2/单学生、三个历史截止日全部、2023-10-18 Class1 与 Class2、首事件边界与前一秒共 11 个用例）与 `verify_c_web_report.md`（复算记录）。
- 测试样例 `data/fixtures/workbench_v1.json` 只在 `data/fixtures/`，不进入 `frontend/public/data/`。

## 3 导出脚本口径（`scripts/export_c_web.py`）

只读取 `outputs/c_questions` 下已审计的中间文件，不读取原始日志、不重新执行清洗、不计算动态指标，也不导出学生和事件。

1. 满分表：38 道唯一题目，满分须为有限正数；整数保持 int。
2. 题目知识点关系：主关系去重 43 条、子关系去重 44 条、合计 87 条；每题至少有 1 个主知识点。
3. 候选异常题清单：8 题；`命中判据数` 必须等于判据列表长度；导出为 `candidate_review: {flagged, hit_count, criteria}`，仅表示“候选需复核”，不直接称为“不合理题目”。
4. 硬校验：`questions=38`、`main_relations=43`、`sub_relations=44`、`relations=87`、`review_candidates=8`；全周期审计 `records_after_all_filters=231805`、`unknown_state_records=6`。
5. 短编号 `Q01..Q38` 按 `title_ID` 升序分配，只用于界面显示；组件与函数之间一律传完整 `title_ID`。
6. 原子写出（临时文件 + `os.replace`），UTF-8、`ensure_ascii=False`、禁止 NaN/Infinity、尾部换行；`generated_at` 为 UTC 秒级时间戳。
7. 顶层字段严格校验，任何多余/缺失字段或非法值都会以 `ExportError` 失败退出（非零退出码）。

## 4 数据契约（与 DEVELOPMENT_PLAN §13 一致）

`c_questions.json` 顶层：

| 字段 | 说明 |
| --- | --- |
| `schema_version` | `"1.0"` |
| `is_fixture` | `false` |
| `timezone` | `"Asia/Shanghai"` |
| `generated_at` | UTC 生成时间（如 `2026-12-16T07:09:09Z`） |
| `generator` | `"scripts/export_c_web.py"` |
| `source` | 输入文件相对路径与说明（静态导出；动态指标由前端按 Scope 与截止时刻计算） |
| `counts` | `{questions:38, main_relations:43, sub_relations:44, relations:87, review_candidates:8}` |
| `full_period_reference` | C 全周期审计参考字段（有效提交 231,805、未知状态 6、组合 50,482、首次/最终正确率等），仅展示/对账，不替代前端动态计算 |
| `questions` | 38 项题目数组，按 `title_ID` 升序 |

`questions[]` 每项：

| 字段 | 说明 |
| --- | --- |
| `title_ID` | 完整题目 ID（唯一标识，所有传递与联动使用它） |
| `short_id` | `Q01..Q38`，仅用于显示 |
| `full_score` | 满分（正整数） |
| `main_knowledge_ids` / `sub_knowledge_ids` | 主/子知识点 ID 数组（排序去重） |
| `knowledge_ids` | 上述并集 |
| `candidate_review` | `{flagged, hit_count, criteria}`；未命中时为 `{false, 0, []}` |

`question_knowledge.json`：`schema_version / is_fixture / timezone / generated_at / generator / counts / question_knowledge`，其中 `question_knowledge` 为 `{title_ID, knowledge_id}` 数组（87 条，已排序且无重复）。

## 5 指标函数（`frontend/src/data/questionMetrics.js`）

纯函数、同步、不修改输入、不读取全局状态；事件由 B 的 `eventIndex.getEvents(scope)` 提供（`getEvents` 不过滤未知状态，C 在聚合时排除并记入 `excluded_records`），C 不另读一份日志。

口径：

- 有效状态 12 种：`Absolutely_Correct`、`Partially_Correct`、`Absolutely_Error`、`Error1`–`Error9`；其他（含乱码/空值）为未知状态，排除出 C 指标。
- 正确仅指 `Absolutely_Correct`；`Partially_Correct` 计得分但不计完全正确。
- 首次 = 每生每题最早时刻有效作答；最近/最终 = 最晚时刻有效作答；同刻多条取最高分，同分按 `source_file`、`source_row`、`event_id` 升序稳定取值；截止条件 `time <= cutoffTime`，不含未来事件。
- 参与人数 = 学生×题目组合数；提交量 = 有效提交条数；平均最近得分率 = 组合等权最近得分率均值（得分/满分）；平均尝试次数 = 组合等权有效提交条数均值。
- 分母为 0 时比例与均值为 `null`（界面显示“无数据”，不计 0 分）；计数为 0。
- 历史时刻界面称“最近作答”，全周期终点称“最终作答”。

API：

```js
import { calculateQuestionMetrics, compareQuestionMetrics } from './data/questionMetrics.js';

const r = calculateQuestionMetrics({
  questions,            // [{title_ID, full_score}, ...]
  events,               // B 的 getEvents(scope) 结果（可含未知状态，C 排除）
  scope: { studentIds, titleIds, cutoffTime },  // [] 表示空集合，不回退全部
});
// r = { questionMetrics, studentQuestionMetrics, quality, summary, sample_records, excluded_records }

const c = compareQuestionMetrics({
  questions, events,    // events 需覆盖两群体学生并集
  titleIds, cutoffTime, titleId,
  leftStudentIds, rightStudentIds,
});
// c = { titleId, left, right, delta, overlap_count, quality }
// left/right 含该题指标 + student_count、covered_questions、total_questions
// delta 为左减右；一侧为 null 时 delta 为 null；overlap_count 为两群体交集人数
```

- 导出常量：`VALID_ANSWER_STATES`（冻结的 12 种状态）、`CORRECT_STATE = 'Absolutely_Correct'`、`QuestionMetricsError`。
- 非法输入（缺字段、类型错、未知题目等）抛 `QuestionMetricsError`。
- `quality` 字段：`input_events, scope_events, valid_events, excluded_unknown_state, excluded_invalid, out_of_scope_events, student_question_pairs, tie_first_pairs, tie_latest_pairs`。

## 6 前端组件与接入（DEVELOPMENT_PLAN §14）

- `frontend/src/components/questions/QuestionSearch.vue`
  - props：`questions, metrics, focusedQuestionId, isFullPeriod, scope`；emit：`select-question(title_ID | null)`。
  - 按短编号/完整 `title_ID` 搜索；排序字段：短编号、参与人数、提交量、首次正确率、最近/最终正确率、平均得分率、平均尝试次数、满分，可切换升/降序；行按钮带 `data-title-id`、`aria-pressed`、`is-focused`；当前聚焦行高亮；`取消聚焦` emit `null`。
  - 行内标签显示满分、参与人数、首次、最近/最终、平均得分率、候选需复核项数；说明文字注明短编号仅用于显示、联动一律传完整 `title_ID`。
- `frontend/src/components/questions/QuestionDetail.vue`
  - props：`titleId, scope, question, metrics, isFullPeriod`；emit：`select-student(student_ID)`、`select-knowledge(knowledge_id)`、`open-trajectory({student_ID, title_ID})`。
  - 同页右侧展开（`data-title-id` 为完整 `title_ID`），显示 6 个指标卡片（参与人数、提交量（C 有效状态）、首次正确率、最近作答/最终正确率、最近/最终平均得分率、平均尝试次数）、候选需复核提示、知识点按钮（`data-knowledge-id`）、口径说明、口径对账（输入/有效/排除未知状态、本题排除记录）。
  - 学生作答明细：按学生编号筛选、默认显示前 30 人、可显示全部；每行显示尝试次数、最近与首次状态/得分率、同刻标记；“查看轨迹”emit `open-trajectory`；另有“无有效作答（无数据，不计 0 分）”名单，可展开并查看轨迹。
- `frontend/src/components/questions/QuestionCompare.vue`
  - props：`compare, question, isFullPeriod`；无 emit。
  - 表头显示当前对比题目的短编号、完整 `title_ID`、口径（全周期终点/同一历史截止时刻 · 同一题集 · 同一题目口径）与满分。
  - 表格行（`data-row`）：`student_count`（群体人数）、`participants`（参与人数/样本量）、`submission_count`（提交量）、`covered_questions`（覆盖题量/题集题量）、`first_accuracy`、`latest_accuracy`、`mean_latest_score_rate`、`mean_attempts`；列为 指标 / 左群体 / 右群体 / 差值 A−B（整数带符号、比率 ±X.XX 个百分点、均值带符号小数；一侧无数据时显示“不计算（一侧无数据）”）。
  - 脚注显示重叠人数，并说明两群体可重叠、不是独立实验组。
- `frontend/src/App.vue`（C 接入部分）：
  - `questions` 来自 `c_questions.json`；`focusedQuestionId` 读取共享状态；`questionResult = calculateQuestionMetrics({questions, events: cutoffEvents, scope})`，其中 `cutoffEvents = index.getEvents(scope)`，`scope = {studentIds: 当前班级+框选, titleIds: 全部 38 题, cutoffTime: 时间轴当前截止时刻}`。
  - 点击题目：`model.change({focusedQuestionId, detailTarget: {type:'question', id} 或 null, selectedEventId: null})`，只聚焦详情，不缩小题目分母（当前 Scope 始终按全部 38 题计算，题目搜索列表需要每道题的当前指标）。
  - 详情选择学生：`detailTarget = {type:'student', id}`；选择知识点：`focusedKnowledgeId = knowledge_id`；查看轨迹：`trajectoryTarget = {student_ID, title_ID}`（复用 B 的 `SubmissionTrajectory`，不改变截止时刻）。
  - 同题对比：A、B 两个固定群体都选定后显示 `.compare-c`（A/B 的 `cohorts` 保持不变）；事件取两群体并集 `index.getEvents({studentIds: unionIds, titleIds: allTitles, cutoffTime})`，调用 `compareQuestionMetrics`，并合并群体名称 `left.name / right.name`；对比题目由 `compareTitleId` 选择（默认第一题）。
  - 与 D 的约定：D 的知识地图点击题目应 emit `select-question(完整 title_ID | null)` 写入同一 `focusedQuestionId`；C 的题目点击也写该状态，供 D 高亮。本分支 D 尚未接入，App 顶部提示“知识地图（D）待接入”，并保留 D 挂载位。
  - `focusedQuestionId` 随撤销/重置恢复（由 A 的 `state.js` 状态机管理）；改班级不清除已聚焦题目，但详情指标按新 Scope 重算；`scope.titleIds` 为 `[]` 时指标返回无数据。

## 7 实测（2026-12-16，本机 Windows，Node 24 / Edge headless）

Node 侧（详见 `outputs/c_questions/web/perf_c.md`）：

| 项目 | 中位耗时 | 结果校验 |
| --- | ---: | --- |
| JSON.parse 全部事件（59.5 MB） | 318 ms | — |
| createEventIndex 构建索引 | 217 ms | — |
| 全班级全题 截至终点：getEvents + calculateQuestionMetrics | 372.9 ms | 有效事件 231,805 / 组合 50,482 |
| 全班级全题 截至 2023-10-18 | 116.3 ms | 有效事件 91,245 / 组合 22,932 |
| Class1 截至终点 | 41.3 ms | 有效事件 19,463 / 组合 3,572 |
| Class1 截至 2023-10-18 | 11.8 ms | 有效事件 4,998 / 组合 1,181 |
| 单人全题 截至终点 | 0.1 ms | 有效事件 75 / 组合 38 |
| Class1 vs Class2 同题对比（Q01，截至终点） | 61.2 ms | 参与 96 vs 92 |
| Class1 vs Class2 同题对比（Q01，截至 2023-10-18） | 15.7 ms | 参与 71 vs 72 |

浏览器侧（headless Edge，本地 dev server，冷缓存）：

- 首次加载到 38 条题目列表与 1,364 人指标就绪：3 次约 1.08–1.10 s；其中 `events.json` 资源加载约 311–337 ms（62.4 MB），`c_questions.json` 约 7–8 ms，DOMContentLoaded 约 85 ms。
- 交互（点击到 DOM 更新，含该范围指标重算与渲染）：点击 Q01 展开详情（全班级全周期，指标已随搜索列表计算）约 0.09–0.21 s；切换班级到 Class1 约 0.07–0.11 s；排序约 0.01–0.02 s；拖到 2023-10-18（Class1）约 0.04 s；取消聚焦约 0.01 s。
- 最重场景：全班级从 Class1 切回“全部班级”（约 23 万条有效事件全量重算）实测约 0.42–0.49 s，接近 500 ms 目标上限；全班级从 2023-10-18 拖回终点约 0.42 s。当前未加缓存（结果实时正确）；若需更顺滑，可按截止日缓存指标或限制时间轴重算频率（见性能报告结论）。

## 8 测试

```powershell
python scripts/verify_c_web.py                       # Python 独立复算 11 个用例 + 与 C 审计产物对账
python -m unittest discover -s tests_c -v            # C 网页导出脚本 28 项测试
cd frontend
node --test tests/questionMetrics.test.mjs tests/questionMetrics.realdata.test.mjs   # C 指标 17+14 项
node --test tests/eventIndex.test.mjs tests/state.test.mjs                          # B 回归 22 项
npm run build                                        # 生产构建
node --test tests/browser.c-smoke.mjs                # C 浏览器交互冒烟 7 项（需 dev server + puppeteer-core）
node --test tests/browser.b-smoke.mjs                # B 浏览器回归 6 项
node tests/perf.c.mjs                                # Node 侧性能测量 → outputs/c_questions/web/perf_c.md
```

- 浏览器测试前先启动：`npm run dev`（或 `node node_modules/vite/bin/vite.js --port 5173 --strictPort`），并 `npm install --no-save puppeteer-core`。
- 环境变量：`WORKBENCH_URL`（默认 `http://localhost:5173/`）、`EDGE_PATH`（默认 Edge 安装路径）。
- C 浏览器冒烟默认把 9 张截图写入 `outputs/c_questions/web/screenshots/`（可用 `C_SCREENSHOT_DIR` 改到临时目录）；运行 B 冒烟时建议设 `B_SCREENSHOT_DIR` 到临时目录，避免覆盖 `outputs/b_behaviors/screenshots/`。
- `questionMetrics.realdata.test.mjs` 依赖 `frontend/public/data/{events,a_students,c_questions,events_daily}.json` 与 `outputs/c_questions/web/verify_expected.json`，运行前先执行导出与 `verify_c_web.py`。

## 9 已知限制与说明

- D 知识地图尚未在本分支接入：`select-question(完整 title_ID|null)` 的状态接口已就位，但“选中结果同步高亮地图”需 D 合入后联调；当前 App 顶部提示“知识地图（D）待接入”。
- `titleIds` 目前为全部 38 题：聚焦知识点缩小题集由 D/A 接入后传入；C 的指标函数与组件已支持任意 `titleIds`（单测覆盖聚焦 k01/k02 与空题集）。
- 同题对比仅在两个固定群体都选定后显示；未选时对比区不渲染。对比只展示指标与差值，不做显著性检验；两群体可重叠，不是独立实验组。
- B 行为事件保留 6 条未知状态（`events.json` 231,811 条），C 指标排除这 6 条（231,805 条）；详情“口径对账”会显示差异来源，B 轨迹仍显示未知状态记录并明确标注。
- 同刻多条提交按“取最高分，其次按来源文件/行号升序”处理；真实数据 91 组同刻记录得分均相同，规则主要保证可复现（去重前 1,083 组多为完全重复行）。
- 时间轴第一版按北京时间自然日截止；全周期终点为事件最大时间戳 2024-01-25 12:58:46（Unix 1706158726）。
- 全班级全周期完整重算约 0.37 s（Node）/ 0.42–0.49 s（浏览器交互），在 500 ms 目标内但接近上限；未做异步分片或“处理中”提示（当前同步计算均能在目标内完成）。
- 浏览器冒烟依赖本机 Edge 与本地 dev server，需要按需安装 `puppeteer-core`（未写入 `package.json` 与 lock）。
- 数据为比赛/模拟数据，结论不当作真实能力评价或因果推断。
