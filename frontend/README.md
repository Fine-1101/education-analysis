# A 模块运行说明

在项目根目录执行：

```powershell
.\.venv\Scripts\python.exe scripts/export_a_web.py
cd frontend
npm install
npm run dev
```

生产构建：npm run build。

已提供工作台骨架、班级选择、学生搜索与详情、矩形框选、固定群体保存删除、两群体对比、重叠人数、撤销与重置。使用A现有全周期学生汇总，不计算历史快照。群体仅保存于当前会话，刷新清空。

B/C/D接入位置在App.vue中明确标注。state.js维护共享选择状态；历史查询接入之前cutoffTime为null，仅表示全周期模式，不能传给要求数值截止时刻的历史查询接口。知识点题集过滤、历史成绩重算和单题轨迹需联合接入后验收，当前没有伪造实现。

群体比较当前提供人数和学生等权成绩，尚未提供两群体唯一题目覆盖的精确比较（需学生题目明细）。现有attempted_questions为每名学生题量，不能相加代替群体唯一题量。

## C 模块（题目交互与结果比较，`c-web` 分支已接入）

在项目根目录执行：

```powershell
python scripts/export_c_web.py            # 生成 frontend/public/data/c_questions.json 与 question_knowledge.json
python scripts/verify_c_web.py            # Python 独立复算并生成 outputs/c_questions/web/verify_expected.json
python scripts/build_web_data.py --with-exports  # 统一入口：A/C/B 导出 + 刷新 data_manifest.json（D 未合入时跳过）
```

C 的数据契约、组件接口、性能实测与已知限制见 `outputs/c_questions/web/C_MODULE_GUIDE.md`；验收对照、数值发现、测试记录与演示步骤见 `outputs/c_questions/web/C_MODULE_REPORT.md`；全组验证清单与缺陷回归见同目录 `全组验证清单.md`、`缺陷复现步骤与回归结果.md`。
