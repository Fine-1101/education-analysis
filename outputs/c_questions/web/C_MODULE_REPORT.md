# C 模块报告：题目交互与结果比较（DEVELOPMENT_PLAN §5）

> 署名：C 组员（姓名、学号待填写）　日期：2026-12-16　分支：`c-web`（基于 `b-web`，含 A 工作台骨架与 B 时间回放/轨迹）

## 1 本模块做了什么

| PLAN2 任务（§5） | 交付 |
| --- | --- |
| 1. 导出 38 道唯一题目的完整编号、满分和关系信息 | `scripts/export_c_web.py` → `frontend/public/data/c_questions.json`（19,783 字节；38 题、满分、主/子知识点、候选需复核标记、全周期参考汇总）与 `question_knowledge.json`（9,224 字节；87 条题目-知识点关系） |
| 2. 与 D 约定节点选择事件，点击题目后同页右侧展开详情，不跳转独立页面 | `QuestionSearch.vue`、`QuestionDetail.vue`、`QuestionCompare.vue` 与 `App.vue` 接入；点击题目只写共享状态 `focusedQuestionId`（完整 `title_ID`）与 `detailTarget`，URL 不变（浏览器测试断言）；D 侧约定 emit `select-question(完整 title_ID \| null)`（D 尚未合入本分支，见 §6.3） |
| 3. 按当前群体与截止时刻计算参与人数、提交量、首次与最近作答正确率、得分率和尝试次数 | `frontend/src/data/questionMetrics.js`：`calculateQuestionMetrics`（`questionMetrics / studentQuestionMetrics / quality / summary / sample_records / excluded_records`）；与 Python 独立复算逐组合一致 |
| 4. 题目搜索和排序定位，选中结果同步高亮地图 | `QuestionSearch.vue`：短编号/完整 `title_ID` 搜索、8 个字段升/降序、当前聚焦行高亮（`is-focused`、`aria-pressed`）、清除聚焦；同一完整 `title_ID` 通过共享状态供 D 地图高亮 |
| 5. 在题目详情选择学生，调用 B 的轨迹组件查看该题提交过程 | `QuestionDetail.vue` 学生明细（默认 30 人/搜索/显示全部/无有效作答名单）；“查看轨迹”写 `trajectoryTarget`，由 B 的 `SubmissionTrajectory` 按同一完整 `title_ID` 与当前截止时刻展示 |
| 6. 对比模式展示两群体同题指标及样本量 | `questionMetrics.js` 的 `compareQuestionMetrics` + `QuestionCompare.vue` + App 中 `.compare-c` 区域：两固定群体选定后显示人数、参与人数、提交量、覆盖题量/题集题量、首次/最近正确率、平均得分率、平均尝试次数、样本量与差值 A−B、重叠人数 |
| 7. 维护全组验证清单、缺陷复现步骤及回归结果 | `outputs/c_questions/web/全组验证清单.md`、`outputs/c_questions/web/缺陷复现步骤与回归结果.md` |

其他交付：`scripts/verify_c_web.py`（Python 独立复算与验收基准）、`tests_c/test_export_c_web.py`（28 项）、`frontend/tests/questionMetrics.test.mjs`（17 项）、`questionMetrics.realdata.test.mjs`（14 项）、`browser.c-smoke.mjs`（7 项）、`perf.c.mjs`、`C_MODULE_GUIDE.md`、`verify_c_web_report.md`、`perf_c.md`、9 张截图（`screenshots/`）。

## 2 数据与口径（与 DEVELOPMENT_PLAN §13 一致）

- 输入：只读 `outputs/c_questions` 下已审计的中间文件与 A 的 `outputs/a_students/records_deduplicated.csv`（`verify_c_web.py` 复算用）；原始数据未改动。
- 静态题目数据：38 道唯一题目（满分分布 1 分 5 题、2 分 5 题、3 分 27 题、4 分 1 题）；题目知识点关系 44 行 → 主关系 43 条 + 子关系 44 条 = 87 条；候选需复核 8 题（命中 ≥2 条判据）；6 道题有多个知识点。
- 导出脚本不读原始日志、不重算指标、不导出学生与事件；`full_period_reference` 仅作参考展示与对账，动态指标由前端按当前 Scope 与截止时刻实时计算。
- 指标口径（`questionMetrics.js`）：
  - 合法状态 12 种：`Absolutely_Correct`、`Partially_Correct`、`Absolutely_Error`、`Error1`–`Error9`；未知状态（乱码/空值）排除。
  - 正确仅指 `Absolutely_Correct`；`Partially_Correct` 计得分但不计完全正确。
  - 首次 = 每生每题最早时刻有效作答；最近/最终 = 最晚时刻有效作答；同刻多条取最高分，同分按 `source_file`、`source_row`、`event_id` 升序稳定取值。
  - 参与人数 = 学生×题目组合数；提交量 = 有效提交条数；平均最近得分率 = 组合等权最近得分率（得分/满分）均值；平均尝试次数 = 组合等权有效提交条数均值。
  - 截止条件 `time <= cutoffTime`，不含未来记录；历史时刻称“截至当前时刻最近作答”，全周期终点（事件最大时间戳 1706158726 = 2024-01-25 12:58:46 北京时间）才称“最终作答”。
  - 分母为 0：比例与均值为 `null`（界面“无数据”，不计 0 分）；计数为 0。
  - 短编号 `Q01..Q38` 只用于显示，所有传递与联动使用完整 `title_ID`。
  - 候选需复核仅表示命中判据的复核对象，不直接称“不合理题目”。
- 与其他模块差 6 条的原因：B 的 `events.json` 共 231,811 条（含 6 条未知状态），C 输入事件 231,811、排除未知状态 6 条后有效 231,805 条，231,811 − 6 = 231,805。6 条为 `state` 字节层面已损坏（U+FFFD）的记录：`SubmitRecord-Class8.csv:10139/16421/16459`（3 名学生对 `Question_x2L7AqbMuTjCwPFy6vNr`）与 `SubmitRecord-Class10.csv:6345/6347/6348`（学生 `c681117f7f586fd730bb` 对 `Question_UXqN1F7G3Sbldz02vZne`）。A 的 `matched_records` 与 B 的事件数均为 231,811；C/D 的合法状态口径为 231,805，差 6 条属口径差异而非丢数据。题目详情“口径对账”与 `quality` 字段显式给出该差异。

## 3 交互契约落点（DEVELOPMENT_PLAN §7、§14）

- **组件 props / emit**（均按 §14 实现）：
  - `QuestionDetail`：props `titleId, scope, question, metrics`（另加可选 `isFullPeriod`）；emit `select-student(student_ID)`、`select-knowledge(knowledge_id)`、`open-trajectory({student_ID, title_ID})`。
  - `QuestionSearch`：props `questions, metrics, focusedQuestionId, isFullPeriod, scope`；emit `select-question(title_ID | null)`。
  - `QuestionCompare`：props `compare, question, isFullPeriod`；无 emit。
  - `SubmissionTrajectory`（B）：props `studentId, titleId, cutoffTime, events`；C 只通过共享状态 `trajectoryTarget` 挂载它，不改变其接口。
- **共享状态（A 的 `state.js` 未改动）**：
  - `focusedQuestionId`：完整 `title_ID` 或 `null`，是题目选中/详情/地图高亮的唯一来源。`App.vue` 的 `onSelectQuestion` 同时写 `focusedQuestionId`、`detailTarget`（`{type:'question', id}` 或 `null`）与 `selectedEventId: null`。
  - 点击题目只聚焦详情，不改变 `selectedStudentIds`、`cutoffTime`、`titleIds`（不隐式缩小分母）；撤销恢复上一操作；重置恢复全班级、全周期、未聚焦题目；已保存固定群体保留，需显式删除。
  - 详情选择学生：`detailTarget = {type:'student', id}`（A 左栏学生详情同步）；选择知识点：`focusedKnowledgeId = knowledge_id`；查看轨迹：`trajectoryTarget = {student_ID, title_ID}`（B 轨迹组件挂载，截止时刻不变）。
  - 同题对比：固定群体 `cohorts` 来自 A；对比区仅在群体 A、B 都选定时显示；对比题目本地选择 `compareTitleId`（默认 Q01）；对比不改变当前分析范围与截止时刻。
  - 播放中任何 `model.change`（点题、选学生、选知识点、查看轨迹）自动暂停（`state.js` 既有 watch）；播放帧只走 `setCutoff(t, transient)`，不产生撤销项。
- **Scope 与计算**：`scope = {studentIds: 当前班级+框选学生, titleIds: 全部 38 题, cutoffTime: 当前截止时刻}`；`cutoffEvents = index.getEvents(scope)`；`questionResult = calculateQuestionMetrics({questions, events: cutoffEvents, scope})`。当前 Scope 始终按全部 38 题计算（搜索列表每行需要当前指标），因此点击题目只重渲染详情、不触发 Scope 重算。对比时事件取两群体并集再调用 `compareQuestionMetrics`。
- **与 D 的接口约定**：D 知识地图点击题目 emit `select-question(完整 title_ID | null)`，由 A 写入同一 `focusedQuestionId`；C 的 `select-knowledge(knowledge_id)` 供 D/A 聚焦知识点。C 不使用短编号作为任何事件参数。

## 4 验收对照（DEVELOPMENT_PLAN §5）

| 验收项 | 结果 | 依据 |
| --- | --- | --- |
| 全周期全部人群题目分析日志 231,805 条 | 通过 | `verify_c_web.py`：valid=231805；`questionMetrics.realdata.test.mjs` 断言；详情口径对账显示“输入 231,811 条，有效 231,805 条，排除未知状态 6 条”；与 `question_analysis_metrics.json` 的 `records_after_all_filters=231805` 一致 |
| 组合 50,482 个 | 通过 | `quality.student_question_pairs=50482`，覆盖 1,364 名学生、38 道题目；与 C 审计 `student_question_pairs=50482` 一致 |
| 首次正确率约 37.16% | 通过 | 0.3715581791529654（37.16%），与审计 `overall_first_accuracy` 一致 |
| 最终正确率约 73.82% | 通过 | 0.738223525216909（73.82%）；另：最终平均得分率 76.39%（0.7638976929070428）、每组合平均尝试 4.59 次（4.5918），与审计一致 |
| 明确与其他模块相差 6 条的原因 | 通过 | B 事件 231,811 条保留 6 条未知状态（3+3 条，state 为 U+FFFD）；C 指标排除未知状态 → 231,805 条；详情“口径对账”和 `quality` 字段显式给出；D 合法状态口径同 C |
| 题目详情、地图高亮、学生轨迹使用同一题目 ID | 部分通过（D 待联调） | 搜索行、详情、对比表、对比下拉均以完整 `title_ID` 为 `data-title-id`/value；轨迹 meta 与学生轨迹事件按同一完整 `title_ID` 查询（浏览器测试断言 Q01 完整 ID 贯穿搜索→详情→轨迹）；D 知识地图未合入本分支，地图高亮需 D 接入后按 `select-question(title_ID\|null)` 联调 |
| 历史结果可用 Python 复算 | 通过 | `scripts/verify_c_web.py` 11 个用例（全周期全部/Class1/Class2/单学生、2023-09-30、2023-11-15、2023-12-31 三个历史截止日的全部学生、2023-10-18 Class1 与 Class2、首事件时刻与前一秒边界）；与 C 审计三件套对账（全周期汇总、38 题×6 字段、50,482 组合逐项）；Node 真实数据测试逐用例核对题指标与组合摘要；报告 `verify_c_web_report.md` |

Python 独立复算（11 个用例，直接读 `records_deduplicated.csv`，不复用前端代码）：

| 用例 | 截止（北京时间） | 范围 | 有效事件 | 组合 | 首次正确率 | 最近/最终正确率 | 平均尝试 |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: |
| full_all | 2024-01-25 12:58:46 | 全部 | 231,805 | 50,482 | 37.16% | 73.82% | 4.59 |
| full_class1 | 2024-01-25 12:58:46 | Class1 | 19,463 | 3,572 | 31.77% | 73.49% | 5.45 |
| full_class2 | 2024-01-25 12:58:46 | Class2 | 13,787 | 3,424 | 38.84% | 77.60% | 4.03 |
| full_single_student | 2024-01-25 12:58:46 | `8b6d1125760bd3939b6e` | 75 | 38 | 65.79% | 97.37% | 1.97 |
| history_2023_09_30 | 2023-09-30 23:59:59 | 全部 | 38,113 | 10,815 | 30.82% | 55.95% | 3.52 |
| history_2023_10_18_class1 | 2023-10-18 23:59:59 | Class1 | 4,998 | 1,181 | 27.43% | 56.73% | 4.23 |
| history_2023_10_18_class2 | 2023-10-18 23:59:59 | Class2 | 3,766 | 1,143 | 37.53% | 66.05% | 3.29 |
| history_2023_11_15 | 2023-11-15 23:59:59 | 全部 | 153,023 | 35,281 | 32.22% | 63.70% | 4.34 |
| history_2023_12_31 | 2023-12-31 23:59:59 | 全部 | 227,570 | 49,379 | 36.46% | 72.71% | 4.61 |
| boundary_first_event | 2023-08-31 16:46:23 | 全部 | 4 | 4 | 100.00% | 100.00% | 1.00 |
| before_first_event | 2023-08-31 16:46:22 | 全部 | 0 | 0 | 无数据 | 无数据 | 无数据 |

## 5 测试记录

| 测试 | 命令 | 结果 |
| --- | --- | --- |
| C 指标 fixture 单测（§15 统一样例 + 边界 + 对比） | `cd frontend; node --test tests/questionMetrics.test.mjs` | 17 项通过 |
| C 真实数据验收（对照 Python 复算） | `cd frontend; node --test tests/questionMetrics.realdata.test.mjs` | 14 项通过（3 项固定断言 + 11 个复算用例） |
| B 单元回归 | `cd frontend; node --test tests/eventIndex.test.mjs tests/state.test.mjs` | 22 项通过（与 C 合计 53 项，0 失败，约 2.27 s） |
| C 网页导出脚本 | `python -m unittest discover -s tests_c -v` | 28 项通过（约 0.64 s） |
| Python 历史复算与对账 | `python scripts/verify_c_web.py` | 11 个用例通过；全周期 231,805 / 50,482 / 37.16% / 73.82% 与审计一致 |
| 生产构建 | `cd frontend; npm run build` | 通过（25 模块；JS 123.50 KB gzip 45.01 KB；CSS 12.34 KB） |
| C 浏览器交互冒烟（headless Edge） | `node --test tests/browser.c-smoke.mjs`（先 `npm run dev`） | 7 项通过，约 18.1 s，截图 9 张 |
| B 浏览器回归（headless Edge） | `node --test tests/browser.b-smoke.mjs`（`B_SCREENSHOT_DIR` 指向临时目录） | 6 项通过，约 46.9 s；未覆盖 B 已提交截图 |
| Node 侧性能测量 | `cd frontend; node tests/perf.c.mjs` | 结果见 `outputs/c_questions/web/perf_c.md` |

- C 指标单测覆盖：12 种合法状态白名单；§15.2 各截止时刻预期值（无事件→null、单条、部分正确、终点、聚焦 k01/k02、只选无提交学生、空集合不回退全部）；未知状态排除且不改变最近有效作答；非法时间/得分计 `excluded_invalid`；同刻取最高分与同分稳定排序；无 NaN/Infinity 且不修改输入；非法输入抛错；`compareQuestionMetrics` 的同刻同题、一侧无数据 delta 为 null、同群体重叠、不同截止结果不同、左减右、题集外题目报错。
- C 真实数据测试覆盖：全周期 231,811 输入 / 6 未知状态排除 / 231,805 有效 / 50,482 组合 / 首次 0.371558 / 最终 0.738224 / 最终平均得分率 0.763898 / 平均尝试 4.5918 / 首次同刻 8 / 最近同刻 13；逐日回溯严格不含未来事件且结果一致；Class1 更早截止日与全周期不同、空题集返回无数据；11 个 Python 复算用例（全部/Class1/Class2/单学生、三个历史截止日、Class1/Class2 历史截止、首事件边界与前一秒）的逐题指标与组合规范化摘要逐一比对（全周期覆盖 50,482 个组合）。
- C 浏览器冒烟覆盖（7 项）：① 初始加载 38 题列表、全周期措辞、详情占位、对比区未显示；② 按短编号/完整 `title_ID`/无匹配搜索，8 个排序字段升降序与稳定次序（期望值由测试内独立函数计算）；③ 点击 Q01 同页展开详情（URL 不变），卡片数值 1,360 / 12,004 / 20.29% / 69.85% / 79.01% / 8.83，候选需复核 4 项判据，知识点按钮，口径对账 231,811/231,805/6，学生明细 30 人分页、另 4 人无数据名单；④ 学生明细选学生同步左栏，查看轨迹按同一完整 `title_ID` 与当前截止时刻渲染，事件条数与逐条来源和独立复算一致；⑤ 历史截止 2023-10-18 Class1：卡片刻度与措辞切换为“最近作答”、数值 71 / 543 / 15.49% / 45.07% / 59.86% / 7.65，轨迹截断；第 1 日无数据显示 0 与“无数据”，96 人无数据名单与空轨迹提示；⑥ 两固定群体同题对比：Class1 vs Class2 的 Q01 全周期与历史截止表格数值、覆盖题量、差值、重叠人数，Q32 切换，Class1 vs Class11 第 1 日一侧无数据（参与人数 0/16、差值 −16，比例/均值“不计算（一侧无数据）”，覆盖题量 0/38 vs 12/38）；⑦ 撤销聚焦恢复占位与分母，重置恢复全班级全周期未聚焦、且不删除已保存群体。
- 截图（`outputs/c_questions/web/screenshots/`）：01 初始全周期题目搜索、02 题目搜索与排序、03 题目详情与口径对账、04 题目详情学生轨迹联动、05 历史截止最近作答、06 历史无数据展示、07 同题群体对比、08 历史截止同题对比、09 撤销与重置。

## 6 数值发现与限制

### 6.1 数据层面的发现（至少两条，均有数值依据）

1. **全周期“首次 37.16% → 最终 73.82%”，最终得分率高于最终正确率。** 231,805 条有效提交、50,482 个学生×题目组合：首次正确率 37.16%，最终正确率 73.82%（+36.66 个百分点）；最终平均得分率 76.39% 高于最终正确率 73.82%，差值来自 `Partially_Correct`（约半分、计得分不计正确）；首次错误经重试最终答对的组合占 42.16%；每组合平均尝试 4.59 次（中位 3 次、最高 152 次）。38 道题最终正确率全部高于首次，最终正确率集中在 68.1%–81.5%，首次正确率跨度 17.0%–59.9%，说明用最终正确率排序会“洗平”题目难度差异，识别高难度题目应以首次正确率为主、平均尝试次数为辅。
2. **候选需复核 8 题是复核线索而非“不合理题目”定论。** 命中 ≥2 条判据的 8 题为 Q01、Q02、Q04、Q09、Q25、Q29、Q31、Q32。例：Q32（`Question_q7OpB2zCMmW9wS8uNt3H`）首次 17.00%、最终 68.06%、参与 1,359、提交 11,445、平均尝试 8.42、最高 152 次；Q01（`Question_3MwAFlmNO8EKrpY5zjUd`）首次 20.29%、最终 69.85%、参与 1,360、提交 12,004、平均尝试 8.83、最终平均得分率 79.01%（得分率明显高于正确率，命中“得分率明显高于正确率”判据）。同为 1 分题的 Q20（`Question_VgKw8PjY1FR6cm2QI9XW`，未命中候选）首次 35.54%、最终 72.35%、参与 1,342、提交 5,849、平均尝试 4.36，可作为低重试题的对照。
3. **同题在群体与时间维度差异明显，必须同时展示样本量与截止时刻。** Q01：Class1 全周期参与 96、提交 1,035、首次 15.63%、最终 71.88%、最终平均得分率 82.29%、平均尝试 10.78；Class2 参与 92、提交 701、首次 16.30%、最终 65.22%、最终平均得分率 78.26%、平均尝试 7.62；差值（Class1−Class2）参与 +4、提交 +334、首次 −0.68 个百分点、最终 +6.66 个百分点、平均尝试 +3.16。截至 2023-10-18，Class1 的 Q01 仅 71 人参与、543 次提交、最近正确率 45.07%（全周期 71.88%），Class1 整体最近正确率 56.73%（全周期 73.49%）；Class2 同日 Q01 为 72 人、405 次、最近正确率 45.83%（全周期 65.22%），Class2 整体最近正确率 66.05%（全周期 77.60%，全周期有效事件 13,787、组合 3,424）。若只看全周期会把阶段性表现高估约 12–27 个百分点，“截至当前时刻最近作答”的措辞与历史截止有必要。
4. **边界数据在真实数据中确实出现。** 6 条未知状态记录（231,811 → 231,805）；去重后 91 组同刻多条提交（去重前 1,083 组；91 组内得分均相同），首次/最近按同刻策略取值的组合分别 8 / 13 个；全周期 Q01 有 4 名学生的范围内无有效作答；第 1 日 2023-08-31 共 180 条事件且全部来自 Class11（Q01：16 人、60 条、首次正确率 0%、最近正确率 6.25%），Class1 当日 0 条 → 历史无数据场景是真实存在的，界面“无数据不计 0 分”与轨迹空提示均按真实数据验证。

### 6.2 性能（详见 `outputs/c_questions/web/perf_c.md` 与 `C_MODULE_GUIDE.md` §7）

- Node 侧（中位数）：`JSON.parse` 全部事件 318 ms，建索引 217 ms；全班级全题截至终点完整重算 372.9 ms（有效事件 231,805 / 组合 50,482），截至 2023-10-18 为 116.3 ms；Class1 截至终点 41.3 ms、截至 2023-10-18 为 11.8 ms；单人全题 0.1 ms；Class1 vs Class2 同题对比 Q01 截至终点 61.2 ms、历史截止 15.7 ms。
- 浏览器侧（headless Edge，本地 dev server，冷缓存）：首次加载到 38 条题目列表与 1,364 人指标就绪约 1.08–1.10 s（`events.json` 62.4 MB 资源加载约 311–337 ms，`c_questions.json` 约 7–8 ms）。交互：点击 Q01 展开详情约 0.09–0.21 s，切到 Class1 约 0.07–0.11 s，排序约 0.01–0.02 s，拖到 2023-10-18（Class1）约 0.04 s，取消聚焦约 0.01 s；最重场景全班级从 Class1 切回全部（约 23 万条有效事件全量重算）约 0.42–0.49 s，全班级拖回终点约 0.42 s——在 500 ms 目标内但接近上限。未加缓存（结果实时正确）；若后续数据量增大，可按截止日缓存指标或限制时间轴重算频率。

### 6.3 限制与未做

- **D 知识地图尚未合入本分支**（无 `scripts/export_d_web.py`，`data_manifest.json` 中 D 为跳过）：`App.vue` 顶部提示“知识地图（D）待接入”；题目的知识点按钮与 `select-question(完整 title_ID|null)` 接口已就位，“选中题目同步高亮地图、聚焦知识点缩小题集”需 D 合入后联调验收。
- `scope.titleIds` 当前固定为全部 38 题（由 App 传入）；C 的指标函数与组件已支持任意 `titleIds`（单测覆盖聚焦 k01/k02 与空题集）。
- 同题对比仅在两个固定群体都选定后显示，且只给指标、样本量、覆盖题量与差值；两群体可重叠（对比表显示重叠人数），不做显著性检验，也不控制题目覆盖差异。
- 历史截止仅按北京时间自然日（B 时间轴粒度），不能任意秒级选时；全周期终点取事件最大时间戳。
- C 指标排除 6 条未知状态，B 轨迹仍会显示这 6 条并明确标注；两模块计数差 6 条属口径差异。
- 真实数据 91 组同刻记录得分均相同，同刻最高分规则的影响无法在真实数据上体现，仅由合成单测覆盖。
- 性能：全班级全周期重算约 0.37 s（Node）/ 0.42–0.49 s（浏览器交互），接近 500 ms 目标上限；无缓存、无异步进度提示；快速连续拖动时间轴会累计重算开销，必要时按 6.2 建议优化。
- 浏览器冒烟依赖本机 Edge 与本地 dev server，且需 `npm install --no-save puppeteer-core`（未写入 `package.json` 与 lock）；截图由 headless 环境生成。
- 数据为比赛/模拟数据，结论不当作真实能力评价或因果推断。

## 7 复现步骤

1. 环境：Python 3（标准库即可）；Node.js ≥ 20 与 npm；可选 Edge/Chrome + `puppeteer-core`（浏览器冒烟）。
2. 在仓库根目录生成/校验数据：
   - `python scripts/export_c_web.py`（或 `python scripts/build_web_data.py --with-exports`，自动运行 A/C/B 导出并刷新 `data_manifest.json`）。
   - `python scripts/verify_c_web.py`（生成 `outputs/c_questions/web/verify_expected.json` 与 `verify_c_web_report.md`）。
3. 启动前端：`cd frontend && npm install && npm run dev`，打开 `http://localhost:5173/`。
4. 测试：按 `C_MODULE_GUIDE.md` §8 的命令依次运行 `tests_c`、`questionMetrics*.test.mjs`、`browser.c-smoke.mjs`、`browser.b-smoke.mjs`、`perf.c.mjs`。

## 8 演示片段

对应标准演示中的“题目定位 → 详情 → 学生单题轨迹 → 两群体比较 → 撤销与重置”环节（截图在 `outputs/c_questions/web/screenshots/`）：

1. **初始全周期（01）**：顶部显示当前范围“全周期终点 2024-01-25 12:58:46”；中央“题目搜索与定位（C）”列出 38 题，Q01 行显示“满分 2 · 参与 1,360 · 首次 20.29% · 最终 69.85% · 平均得分率 79.01% · 候选需复核 4 项”；右侧提示在搜索或地图中点击题目后展开。
2. **题目搜索与排序（02）**：输入 `Q32` 或完整 `Question_q7OpB2zCMmW9wS8uNt3H` 定位；排序选“首次正确率/最近·最终正确率/参与人数/平均尝试次数/满分”等并切换升/降序；无匹配显示“没有匹配的题目。”；点“取消聚焦”恢复未聚焦。
3. **点击 Q01 同页展开详情（03）**：URL 不变，右侧展开详情：6 个卡片 1,360 / 12,004 / 20.29% / 69.85% / 79.01% / 8.83；候选需复核提示（命中 4 项判据）；知识点按钮 `t5V9e`、`t5V9e_e1k6cixp`；口径说明与口径对账（输入 231,811、有效 231,805、排除未知状态 6）；学生作答明细 1,360 人（默认前 30、可搜索/显示全部），另有 4 人无有效作答。
4. **学生与 B 轨迹联动（04）**：在学生明细点学生编号（左栏学生详情同步定位），点“查看轨迹”后右侧 B 轨迹按同一完整 `title_ID` 与当前截止时刻列出全部尝试，逐条点击查看状态、得分、北京时间与来源（文件/行号、event_id）。
5. **历史截止（05）**：班级选 Class1，拖动时间轴到 2023-10-18；详情措辞变为“最近作答正确率/最近平均得分率”，卡片 71 人 / 543 次 / 15.49% / 45.07% / 59.86% / 7.65，与 Python 复算 `history_2023_10_18_class1` 一致；学生轨迹只剩该时刻前的记录。
6. **无数据展示（06）**：时间轴拖到第 1 日 2023-08-31（Class1 当日无提交）：参与人数/提交量显示 0，比例与均值显示“无数据”；提示“当前范围内没有学生在该题上有有效作答，指标显示无数据（不计 0 分）”“范围内另有 96 名学生无有效作答”；无数据学生轨迹显示“该学生在此时刻前没有这道题的提交记录（无数据，不是 0 分）”。
7. **两固定群体同题对比（07、08）**：左栏保存固定群体“一班群体”（Class1）、“二班群体”（Class2）；在“固定群体对比”区选择群体 A/B 后出现“同题指标对比（C）”，选择 Q01：群体人数 96/92，参与人数 96/92（+4），提交量 1,035/701（+334），覆盖题量 38/38，首次正确率 15.63%/16.30%（−0.68 个百分点），最终正确率 71.88%/65.22%（+6.66 个百分点），最终平均得分率 82.29%/78.26%（+4.03 个百分点），平均尝试次数 10.78/7.62（+3.16），脚注“重叠 0 人”。拖到 2023-10-18 后切换为“最近作答”口径：参与 71/72、最近正确率 45.07%/45.83%（−0.76 个百分点）、最近平均得分率 59.86%/52.08%、平均尝试 7.65/5.63；第 1 日将群体 B 换成“十一班群体”（Class11）：参与人数 0/16（−16）、提交量 0/60（−60）、左列比例与均值“无数据”、差值“不计算（一侧无数据）”，覆盖题量 0/38 vs 12/38。刷新前删除群体即可清除对比区。
8. **撤销与重置（09）**：点“撤销”撤销题目聚焦，详情回到占位、搜索行高亮清除、分析范围与提交量不变；点“重置”恢复全班级、全周期终点、未聚焦题目；已保存固定群体保留，需显式删除。
9. **D 知识点与地图（当前分支未接入）**：C 的“知识点按钮”emit `select-knowledge(knowledge_id)` 与点击题目写 `focusedQuestionId` 已就绪，D 合入后在同一页面内完成“点题目 ↔ 地图高亮 ↔ 知识点题集”联动。
