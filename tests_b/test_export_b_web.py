"""B 模块数据导出回归测试（unittest；无第三方测试框架依赖）。

运行：python -m unittest discover -s tests_b -v
"""
from __future__ import annotations

import csv
import json
import sys
import tempfile
import unittest
from datetime import datetime, timezone, timedelta
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))

import export_b_web as ebw  # noqa: E402

BJ = timezone(timedelta(hours=8))
TZ = ebw.TZ_OFFSET
DAY = 86400


def to_bj(t: int) -> str:
    return datetime.fromtimestamp(t, tz=BJ).strftime("%Y-%m-%d %H:%M:%S")


class TempProject(unittest.TestCase):
    """用临时目录构造记录文件与学生表，验证口径与边界。"""

    def build(self, rows: list[dict]) -> tuple[Path, dict]:
        tmp = Path(tempfile.mkdtemp(prefix="b_export_test_"))
        records = tmp / "records.csv"
        fields = ["index", "class", "time", "state", "score", "title_ID", "student_ID", "source_file"]
        with records.open("w", encoding="utf-8-sig", newline="") as f:
            w = csv.DictWriter(f, fieldnames=fields)
            w.writeheader()
            for r in rows:
                w.writerow(r)
        out = tmp / "out"
        tmp_students = tmp / "students.csv"
        tmp_students.write_text("index,student_ID,sex,age,major\n1,s01,,,\n2,s02,,,\n", encoding="utf-8")
        tmp_titles = tmp / "titles.csv"
        tmp_titles.write_text("index,title_ID,score,knowledge,sub_knowledge\n1,q01,1,k1,sk1\n2,q02,1,k1,sk1\n", encoding="utf-8")
        old = (ebw.STUDENT_FILE, ebw.TITLE_FILE, ebw.A_METRICS_FILE)
        ebw.STUDENT_FILE = tmp_students
        ebw.TITLE_FILE = tmp_titles
        ebw.A_METRICS_FILE = tmp / "none.json"
        try:
            result = ebw.export(records, out)
        finally:
            ebw.STUDENT_FILE, ebw.TITLE_FILE, ebw.A_METRICS_FILE = old
        events = json.loads((out / "events.json").read_text(encoding="utf-8"))
        return out, events, result["meta"], result["days"]

    def test_unmatched_student_excluded(self):
        out, events, meta, _ = self.build([
            {"index": 0, "class": "Class1", "time": 1700000000, "state": "Error1", "score": 0,
             "title_ID": "q01", "student_ID": "s01", "source_file": "A.csv"},
            {"index": 1, "class": "Class1", "time": 1700000001, "state": "Error1", "score": 0,
             "title_ID": "q01", "student_ID": "ghost", "source_file": "A.csv"},
        ])
        self.assertEqual(len(events), 1)
        self.assertEqual(events[0]["event_id"], "A.csv:1")
        self.assertEqual(meta["counts"]["excluded_unmatched_student"], 1)

    def test_unknown_state_kept_and_marked(self):
        _, events, meta, _ = self.build([  # noqa: F811
            {"index": 0, "class": "Class1", "time": 1700000000, "state": "Absolutely_Correct", "score": 1,
             "title_ID": "q01", "student_ID": "s01", "source_file": "A.csv"},
            {"index": 1, "class": "Class1", "time": 1700000001, "state": "?????", "score": 0,
             "title_ID": "q01", "student_ID": "s02", "source_file": "A.csv"},
        ])
        self.assertEqual(len(events), 2)
        unknown = [e for e in events if e.get("is_unknown_state")]
        self.assertEqual(len(unknown), 1)
        self.assertEqual(unknown[0]["state"], "?????")
        self.assertEqual(meta["counts"]["unknown_state_records"], 1)
        self.assertEqual(meta["state_counts"].get("未知状态"), 1)

    def test_time_int_bj_day_boundary(self):
        # 2023-09-01 00:00:00 北京时间 = 1693497600；前一秒属于 2023-08-31
        t0 = 1693497600
        _, events, _, days = self.build([
            {"index": 0, "class": "Class1", "time": t0 - 1, "state": "Error1", "score": 0,
             "title_ID": "q01", "student_ID": "s01", "source_file": "A.csv"},
            {"index": 1, "class": "Class1", "time": t0, "state": "Error1", "score": 0,
             "title_ID": "q02", "student_ID": "s02", "source_file": "A.csv"},
        ])
        self.assertEqual([e["time"] for e in events], [t0 - 1, t0])
        d = {x["date"]: x for x in days["days"]}
        self.assertIn("2023-08-31", d)
        self.assertIn("2023-09-01", d)
        self.assertEqual(d["2023-08-31"]["event_count"], 1)
        self.assertEqual(d["2023-09-01"]["event_count"], 1)
        self.assertEqual(d["2023-08-31"]["end_time"], t0 - 1)
        self.assertEqual(d["2023-09-01"]["start_time"], t0)
        self.assertEqual(days["days_without_events"], 0)

    def test_same_time_stable_event_id_order(self):
        t = 1700000000
        _, events, _, _ = self.build([
            {"index": 9, "class": "Class1", "time": t, "state": "Error1", "score": 0,
             "title_ID": "q01", "student_ID": "s01", "source_file": "A.csv"},
            {"index": 2, "class": "Class1", "time": t, "state": "Error2", "score": 0,
             "title_ID": "q01", "student_ID": "s01", "source_file": "A.csv"},
            {"index": 5, "class": "Class1", "time": t + 1, "state": "Error3", "score": 0,
             "title_ID": "q01", "student_ID": "s01", "source_file": "A.csv"},
        ])
        # 排序按 (time, event_id 字符串)：同刻按 event_id 稳定排列，不借助出现顺序伪造真实先后
        self.assertEqual([e["event_id"] for e in events], ["A.csv:10", "A.csv:3", "A.csv:6"])

    def test_invalid_time_rows_excluded(self):
        _, events, meta, _ = self.build([
            {"index": 0, "class": "Class1", "time": "abc", "state": "Error1", "score": 0,
             "title_ID": "q01", "student_ID": "s01", "source_file": "A.csv"},
            {"index": 1, "class": "Class1", "time": "1700000000.5", "state": "Error1", "score": 0,
             "title_ID": "q01", "student_ID": "s01", "source_file": "A.csv"},
        ])
        self.assertEqual(events, [])
        self.assertEqual(meta["counts"]["bad_integer_time"], 2)
        self.assertEqual(meta["stats"]["excluded_invalid"], 2)

    def test_blank_state_is_null_and_unknown(self):
        _, events, meta, _ = self.build([
            {"index": 0, "class": "Class1", "time": 1700000000, "state": "", "score": 0,
             "title_ID": "q01", "student_ID": "s01", "source_file": "A.csv"},
        ])
        self.assertIsNone(events[0]["state"])
        self.assertTrue(events[0].get("is_unknown_state"))
        self.assertEqual(meta["counts"]["unknown_state_records"], 1)


@unittest.skipUnless(ebw.RECORDS_FILE.exists(), "需要先运行 scripts/a_students.py")
class RealData(unittest.TestCase):
    """与 PLAN2 §4 验收及 A 指标对账。"""

    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.mkdtemp(prefix="b_export_real_")
        cls.out = Path(cls.tmp)
        cls.result = ebw.export(ebw.RECORDS_FILE, cls.out)
        cls.events = json.loads((cls.out / "events.json").read_text(encoding="utf-8"))
        cls.meta = cls.result["meta"]
        cls.daily = json.loads((cls.out / "events_daily.json").read_text(encoding="utf-8"))

    def test_total_matches_acceptance(self):
        self.assertEqual(len(self.events), 231811)
        self.assertEqual(self.meta["counts"]["excluded_unmatched_student"], 1)
        self.assertEqual(self.meta["counts"]["matched_equals_a_metrics"], True)
        self.assertEqual(self.meta["counts"]["unique_students"], 1364)
        self.assertEqual(self.meta["counts"]["unique_titles"], 38)
        self.assertEqual(self.meta["counts"]["student_question_pairs"], 50482)
        self.assertEqual(self.meta["counts"]["unknown_state_records"], 6)
        self.assertEqual(self.meta["stats"]["input_rows"], 231812)

    def test_times_sorted_and_int(self):
        times = [e["time"] for e in self.events]
        self.assertEqual(times, sorted(times))
        self.assertTrue(all(isinstance(t, int) for t in times))

    def test_daily_index_consistent(self):
        self.assertEqual(sum(d["event_count"] for d in self.daily["days"]), 231811)
        self.assertEqual(self.daily["span_days"], 148)
        self.assertEqual(self.daily["days_without_events"], 4)
        self.assertEqual(self.daily["days_without_events"], self.daily["span_days"] - self.daily["day_count"])
        self.assertEqual(self.daily["min_event_time"], 1693471583)
        self.assertEqual(self.daily["max_event_time"], 1706158726)
        for d in self.daily["days"]:
            self.assertEqual(d["start_time"] % DAY, (-TZ) % DAY)
            self.assertEqual(d["end_time"] - d["start_time"], DAY - 1)

    def test_known_states_only_twelve_plus_unknown(self):
        known = {"Absolutely_Correct", "Absolutely_Error", "Partially_Correct"} | {f"Error{i}" for i in range(1, 10)}
        odd = [e for e in self.events if e["state"] not in known]
        self.assertEqual(len(odd), 6)
        self.assertTrue(all(e.get("is_unknown_state") for e in odd))
        self.assertEqual({e["state"] for e in odd}, {"\ufffd" * 7})

    def test_event_id_is_source_file_and_row(self):
        for e in self.events[:1000]:
            self.assertEqual(e["event_id"], f"{e['source_file']}:{e['source_row']}")
            self.assertGreaterEqual(e["source_row"], 1)
        ids = [e["event_id"] for e in self.events]
        self.assertEqual(len(ids), len(set(ids)))

    def test_spot_check_against_records_csv(self):
        import pandas as pd
        rec = pd.read_csv(ebw.RECORDS_FILE, dtype={"student_ID": "string", "title_ID": "string", "source_file": "string"})
        rec["event_id"] = rec["source_file"] + ":" + (rec["index"].astype(int) + 1).astype(str)
        sample = self.events[::20000]
        by_id = rec.set_index("event_id")
        for e in sample:
            row = by_id.loc[e["event_id"]]
            self.assertEqual(row["student_ID"], e["student_ID"])
            self.assertEqual(row["title_ID"], e["title_ID"])
            self.assertEqual(int(float(row["time"])), e["time"])
            self.assertEqual(row["class"], e["class_name"])
            self.assertEqual(int(row["score"]), e["score"])
            self.assertEqual(row["state"], e["state"])

    def test_two_students_two_titles_match_filtered_log(self):
        # 抽查两名学生的两道题（验收：轨迹逐条对应清洗日志）
        import pandas as pd
        rec = pd.read_csv(ebw.RECORDS_FILE, dtype={"student_ID": "string", "title_ID": "string", "source_file": "string"})
        rec = rec[rec["student_ID"].isin({"8b6d1125760bd3939b6e", "63eef37311aaac915a45"})]
        pairs = rec.groupby(["student_ID", "title_ID"]).size().sort_values(ascending=False)
        checked = 0
        for (sid, tid), n in pairs.items():
            ev = [e for e in self.events if e["student_ID"] == sid and e["title_ID"] == tid]
            if len(ev) < 2:
                continue
            raw = rec[(rec["student_ID"] == sid) & (rec["title_ID"] == tid)]
            self.assertEqual(len(ev), len(raw))
            ev_sorted = sorted(ev, key=lambda e: (e["time"], e["event_id"]))
            raw_sorted = raw.assign(t=raw["time"].astype(float).astype(int)).sort_values(["t", "source_file", "index"])
            self.assertEqual([e["time"] for e in ev_sorted], raw_sorted["t"].tolist())
            self.assertEqual([e["state"] for e in ev_sorted], raw_sorted["state"].tolist())
            self.assertEqual([e["score"] for e in ev_sorted], raw_sorted["score"].astype(int).tolist())
            checked += 1
            if checked >= 4:
                break
        self.assertGreaterEqual(checked, 2)

    def test_bj_display(self):
        self.assertEqual(to_bj(1693526400), "2023-09-01 08:00:00")
        self.assertEqual(to_bj(1693471583), "2023-08-31 16:46:23")
        self.assertEqual(to_bj(1706158726), "2024-01-25 12:58:46")


if __name__ == "__main__":
    unittest.main()
