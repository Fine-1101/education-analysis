# 环境运行说明

## 运行环境
- Python：本次合并使用项目 `.venv` 中的 Python 运行，不依赖成员个人的 miniconda 路径。
- pandas 3.1.1
- matplotlib 3.11.2
- numpy 2.5.4

## 依赖安装
```powershell
python -m pip install pandas matplotlib
```

## 运行顺序

在项目根目录执行（B 读取 A 的去重输出）：

```powershell
.\.venv\Scripts\python.exe -X utf8 scripts/a_students.py
.\.venv\Scripts\python.exe -X utf8 scripts/b_behaviors.py
```

时间分析采用北京时间；异常时间及无法匹配学生表的记录单独存档，不参与行为统计。
最终状态按最大时间戳提取，同一最晚时刻存在不同状态时标记为不确定。
