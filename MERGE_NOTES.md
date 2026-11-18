# ABCD 分支合并说明

合并日期：2026-11-18。目标分支：`main`。

## 已整合的分支

- `origin/b-behaviors`：行为与时间分析。
- `origin/c_questions`：题目与作答表现。
- `origin/d_knowledge`：知识点分析；该分支历史独立，使用允许无共同祖先的合并。

D 分支与 main 的四张 A 图表发生二进制冲突，保留 main 的版本。
排除分支夹带的 `.idea`、`.gitignore.local_backup`、`data_local_backup`；这些内容仍可从原成员分支找回。本地 IDE 配置已恢复，原始数据和本地 docs 未修改。

## 修复事项

1. B：过滤无法匹配学生表的 1 条记录，保留审计，避免将异常编号计为第 1,365 名学生。
2. B：先按时间排序再取最终状态；同一最晚时刻不同状态标记为不确定。
3. B：越界或无法解析的时间实际排除出时间分析，与质量检查说明一致。
4. C：同刻取最高分的规则此前在最终作答处因 `tail(1)` 取到最低分；改为同刻先保留最高分再取最晚时刻。当前数据的总体成绩结果不变。
5. 更新官方说明来源、B 的统计结论与运行说明、D 的流程图和全组指标字典。

## 运行方式

在项目根目录使用已有虚拟环境：

```powershell
.\.venv\Scripts\python.exe -X utf8 scripts/a_students.py
.\.venv\Scripts\python.exe -X utf8 scripts/a_scores.py
.\.venv\Scripts\python.exe -X utf8 scripts/b_behaviors.py
.\.venv\Scripts\python.exe -X utf8 scripts/c_questions.py
.\.venv\Scripts\python.exe -X utf8 scripts/d_knowledge.py
```

新环境先执行 `python -m venv .venv`，再执行 `.\.venv\Scripts\python.exe -m pip install pandas matplotlib numpy`。
C 的 Word 汇编脚本 `build_c_docx.py` 另需 `python-docx`；本次验证范围是五个数据分析脚本，不含重新排版 Word。

## 数据口径

| 模块 | 分析日志数 | 学生数 | 学生-题目组合数 |
| --- | ---: | ---: | ---: |
| A | 231811 | 1364 | 50482 |
| B | 231811 | 1364 | 50482 |
| C | 231805 | 1364 | 50482 |
| D | 231811 | 1364 | 50482 |

C 额外排除 6 条损坏状态；A/D 的得分分析使用有效数值得分，B 的时间分析保留这些行为记录。这是分析范围差异，不是合并漏数。
原始记录 232818 条，九字段重复排除 1006 条，未匹配学生排除 1 条。原始数据未改写。

详细定义见 `outputs/d_knowledge/report/全组指标字典.md`。`TEAM_PLAN.md` 中 B 独立运行的要求是原计划，当前实际实现依赖 A 的去重输出。

## 验证结果

- 五个数据分析脚本完整运行通过，所有 Python 脚本语法检查通过。
- A/B 逐学生的班级、提交次数和参与题量一致；B 最终状态与最大时间戳独立复算一致。
- A/D 的 50,482 个最终作答组合及得分率逐项一致。
- C 最终分数与最晚时刻最高分独立复算一致。
- B 的非法、越界及边界时间用例通过；C 最晚时刻不同分数的回归用例通过。
- 原始数据与合并前 main 完全一致，`git diff --check` 通过。
