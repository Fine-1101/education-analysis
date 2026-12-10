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
