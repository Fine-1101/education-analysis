"""导出A网页全周期基准；历史指标由B的事件查询接入后提供。"""
from pathlib import Path
import csv
import json

ROOT = Path(__file__).resolve().parents[1]
with (ROOT / 'outputs/a_students/tables/student_summary.csv').open(encoding='utf-8-sig', newline='') as f:
    rows = list(csv.DictReader(f))
students = []
for row in rows:
    students.append({k: row[k] or None for k in ['student_ID', 'class_name', 'sex', 'major']})
    students[-1].update(age=int(row['age']), submission_count=int(row['submission_count']),
                        attempted_questions=int(row['attempted_questions']),
                        mean_score_rate=float(row['mean_score_rate']) if row['mean_score_rate'] else None)
dest = ROOT / 'frontend/public/data/a_students.json'
dest.parent.mkdir(parents=True, exist_ok=True)
dest.write_text(json.dumps({'schema_version':'1.0', 'is_fixture':False, 'scope':'full_period',
                           'students':students}, ensure_ascii=False), encoding='utf-8')
print(dest)
