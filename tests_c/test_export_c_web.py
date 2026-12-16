# -*- coding: utf-8 -*-
"""C 模块网页数据导出回归测试（unittest；无第三方测试框架依赖）。

运行：python -m unittest discover -s tests_c -v
"""
from __future__ import annotations

import csv
import json
import math
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))

import export_c_web as ecw  # noqa: E402


def read_json(path: Path):
    return json.loads(path.read_text(encoding="utf-8"))


def write_csv(path: Path, fieldnames: list[str], rows: list[list[str]]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", encoding="utf-8-sig", newline="") as handle:
        writer = csv.writer(handle)
        writer.writerow(fieldnames)
        writer.writerows(rows)


class RealExportTests(unittest.TestCase):
    """用仓库内 C 已审计中间文件导出到临时目录，核对契约与静态数据验收。"""

    @classmethod
    def setUpClass(cls):
        cls._tmp = tempfile.TemporaryDirectory(prefix="c_export_real_")
        cls.out = Path(cls._tmp.name) / "data"
        ecw.export(cls.out)
        cls.questions = read_json(cls.out / "c_questions.json")
        cls.relations = read_json(cls.out / "question_knowledge.json")

    @classmethod
    def tearDownClass(cls):
        cls._tmp.cleanup()

    def test_outputs_written_atomically_without_nan(self):
        self.assertTrue((self.out / "c_questions.json").is_file())
        self.assertTrue((self.out / "question_knowledge.json").is_file())
        self.assertEqual(list(self.out.glob("*.tmp")), [])
        for name in ("c_questions.json", "question_knowledge.json"):
            text = (self.out / name).read_text(encoding="utf-8")
            self.assertNotIn("NaN", text)
            self.assertNotIn("Infinity", text)
            self.assertTrue(text.endswith("\n"))
            read_json(self.out / name)

    def test_question_counts_and_top_level_fields(self):
        payload = self.questions
        self.assertEqual(set(payload), ecw.TOP_LEVEL_FIELDS)
        self.assertEqual(payload["schema_version"], "1.0")
        self.assertIs(payload["is_fixture"], False)
        self.assertEqual(payload["timezone"], "Asia/Shanghai")
        self.assertEqual(payload["generator"], "scripts/export_c_web.py")
        self.assertRegex(payload["generated_at"], r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$")
        counts = payload["counts"]
        self.assertEqual(
            counts,
            {
                "questions": 38,
                "main_relations": 43,
                "sub_relations": 44,
                "relations": 87,
                "review_candidates": 8,
            },
        )
        self.assertEqual(len(payload["questions"]), 38)
        self.assertEqual(len(self.relations["question_knowledge"]), 87)
        self.assertEqual(self.relations["counts"], {
            "relations": 87, "main_relations": 43, "sub_relations": 44,
        })
        self.assertEqual(self.relations["generator"], "scripts/export_c_web.py")
        self.assertIs(self.relations["is_fixture"], False)
        self.assertEqual(self.relations["schema_version"], "1.0")

    def test_questions_sorted_short_id_and_full_fields(self):
        questions = self.questions["questions"]
        title_ids = [q["title_ID"] for q in questions]
        self.assertEqual(title_ids, sorted(title_ids))
        self.assertEqual(len(set(title_ids)), 38)
        self.assertEqual([q["short_id"] for q in questions], [f"Q{i:02d}" for i in range(1, 39)])
        for q in questions:
            self.assertEqual(
                set(q),
                {
                    "title_ID", "short_id", "full_score", "main_knowledge_ids",
                    "sub_knowledge_ids", "knowledge_ids", "candidate_review",
                },
            )
            self.assertIsInstance(q["full_score"], (int, float))
            self.assertGreater(q["full_score"], 0)
            self.assertTrue(math.isfinite(q["full_score"]))
            self.assertTrue(q["main_knowledge_ids"])
            self.assertEqual(q["main_knowledge_ids"], sorted(set(q["main_knowledge_ids"])))
            self.assertEqual(q["sub_knowledge_ids"], sorted(set(q["sub_knowledge_ids"])))
            self.assertEqual(
                q["knowledge_ids"],
                sorted(set(q["main_knowledge_ids"]) | set(q["sub_knowledge_ids"])),
            )
            review = q["candidate_review"]
            self.assertEqual(set(review), {"flagged", "hit_count", "criteria"})
            self.assertIsInstance(review["flagged"], bool)
            self.assertEqual(review["hit_count"], len(review["criteria"]))
            if not review["flagged"]:
                self.assertEqual(review["criteria"], [])
                self.assertEqual(review["hit_count"], 0)
        a = [q for q in questions if q["short_id"] == "Q01"][0]
        self.assertEqual(a["title_ID"], "Question_3MwAFlmNO8EKrpY5zjUd")
        self.assertEqual(a["full_score"], 2)
        self.assertTrue(a["candidate_review"]["flagged"])
        self.assertEqual(a["candidate_review"]["hit_count"], 4)
        self.assertEqual(a["main_knowledge_ids"], ["t5V9e"])
        self.assertEqual(a["sub_knowledge_ids"], ["t5V9e_e1k6cixp"])

    def test_relation_payload_consistent_with_questions(self):
        relations = self.relations["question_knowledge"]
        self.assertEqual(len(relations), 87)
        keys = [(r["title_ID"], r["knowledge_id"]) for r in relations]
        self.assertEqual(keys, sorted(keys))
        self.assertEqual(len(set(keys)), len(keys))
        by_title = {q["title_ID"]: q for q in self.questions["questions"]}
        for title_id, knowledge_id in keys:
            self.assertIn(title_id, by_title)
            self.assertIn(knowledge_id, by_title[title_id]["knowledge_ids"])
        self.assertTrue(all(knowledge_id for _, knowledge_id in keys))
        # 主关系 43 条 + 子关系 44 条：子关系均以对应主知识点前缀开头
        sub_keys = [(q["title_ID"], s) for q in by_title.values() for s in q["sub_knowledge_ids"]]
        self.assertEqual(len(sub_keys), 44)
        for q in by_title.values():
            for sub in q["sub_knowledge_ids"]:
                self.assertTrue(
                    any(sub.startswith(main + "_") for main in q["main_knowledge_ids"]),
                    f"{q['title_ID']} 的子知识点 {sub} 不属于任何主知识点",
                )
        for q in by_title.values():
            self.assertIn((q["title_ID"], q["main_knowledge_ids"][0]), set(keys))

    def test_candidate_review_flags_from_table(self):
        with ecw.CANDIDATE_FILE.open("r", encoding="utf-8-sig", newline="") as handle:
            rows = list(csv.DictReader(handle))
        self.assertEqual(len(rows), 8)
        expected = {r["title_ID"].strip() for r in rows}
        flagged = {q["title_ID"] for q in self.questions["questions"] if q["candidate_review"]["flagged"]}
        self.assertEqual(flagged, expected)
        for q in self.questions["questions"]:
            if q["candidate_review"]["flagged"]:
                self.assertGreaterEqual(q["candidate_review"]["hit_count"], 2)
                self.assertTrue(q["candidate_review"]["criteria"])
                for criterion in q["candidate_review"]["criteria"]:
                    self.assertIsInstance(criterion, str)
                    self.assertTrue(criterion)

    def test_full_period_reference_matches_audit(self):
        audit = read_json(ecw.METRICS_FILE)
        reference = self.questions["full_period_reference"]
        for field in ecw.REFERENCE_FIELDS:
            if field in audit:
                self.assertEqual(reference[field], audit[field], field)
        self.assertEqual(reference["records_after_all_filters"], 231805)
        self.assertEqual(reference["unknown_state_records"], 6)
        self.assertEqual(reference["unique_questions"], 38)
        self.assertEqual(reference["student_question_pairs"], 50482)
        self.assertEqual(reference["candidate_questions"], 8)
        self.assertAlmostEqual(reference["overall_first_accuracy"], 0.3715581791529654, places=12)
        self.assertAlmostEqual(reference["overall_final_accuracy"], 0.738223525216909, places=12)

    def test_titles_match_b_events_full_title_id(self):
        events_path = ROOT / "frontend" / "public" / "data" / "events.json"
        if not events_path.is_file():
            self.skipTest("events.json 尚未生成")
        raw = read_json(events_path)
        events = raw if isinstance(raw, list) else raw["events"]
        event_titles = {e["title_ID"] for e in events}
        exported = {q["title_ID"] for q in self.questions["questions"]}
        self.assertEqual(exported, event_titles)
        self.assertEqual(len(event_titles), 38)
        # 短编号只作显示：导出与事件中均不出现 short_id 形式的 title_ID
        self.assertTrue(all(t.startswith("Question_") for t in event_titles))

    def test_no_student_or_event_fields_leak_into_c_payloads(self):
        text = json.dumps(self.questions, ensure_ascii=False) + json.dumps(self.relations, ensure_ascii=False)
        for forbidden in ('"student_ID"', '"event_id"', '"events"'):
            self.assertNotIn(forbidden, text)


class TempInputValidationTests(unittest.TestCase):
    """用真实行构造坏输入，覆盖导出的校验与报错路径。"""

    @classmethod
    def setUpClass(cls):
        cls.score_rows = ecw.read_csv("每题唯一分值表.csv", ecw.FULL_SCORE_FILE, ["title_ID", "full_score"])
        cls.relation_rows = ecw.read_csv("题目知识点关系表.csv", ecw.RELATION_FILE, ["title_ID", "knowledge", "sub_knowledge"])
        cls.candidate_rows = ecw.read_csv("候选异常题清单.csv", ecw.CANDIDATE_FILE, ["title_ID", "命中判据数", "判据"])

    def assertExportError(self, fn, message_part: str):
        with self.assertRaises(ecw.ExportError) as ctx:
            fn()
        self.assertIn(message_part, str(ctx.exception))

    def test_parse_full_score_accepts_int_and_float(self):
        self.assertEqual(ecw.parse_full_score("q", "2"), 2)
        self.assertIsInstance(ecw.parse_full_score("q", "2"), int)
        self.assertEqual(ecw.parse_full_score("q", "1.5"), 1.5)
        self.assertEqual(ecw.parse_full_score("q", " 3 "), 3)

    def test_parse_full_score_rejects_invalid(self):
        for raw in ("abc", "", "0", "-1", "NaN", "inf", "1,2"):
            with self.subTest(raw=raw):
                with self.assertRaises(ecw.ExportError):
                    ecw.parse_full_score("q", raw)

    def test_duplicate_title_in_score_table(self):
        rows = self.score_rows + [dict(self.score_rows[0])]
        self.assertExportError(
            lambda: ecw.build_questions(rows, self.relation_rows, self.candidate_rows),
            "题目重复",
        )

    def test_wrong_question_count(self):
        self.assertExportError(
            lambda: ecw.build_questions(self.score_rows[:-1], self.relation_rows, self.candidate_rows),
            "唯一题目数量",
        )

    def test_relation_unknown_title(self):
        rows = self.relation_rows[:-1] + [{
            "title_ID": "Question_NotExists",
            "knowledge": self.relation_rows[0]["knowledge"],
            "sub_knowledge": self.relation_rows[0]["sub_knowledge"],
        }]
        self.assertExportError(
            lambda: ecw.build_questions(self.score_rows, rows, self.candidate_rows),
            "不存在的题目",
        )

    def test_relation_count_mismatch(self):
        rows = [dict(r) for r in self.relation_rows]
        rows = rows[:-1]
        self.assertExportError(
            lambda: ecw.build_questions(self.score_rows, rows, self.candidate_rows),
            "关系去重后",
        )

    def test_candidate_unknown_title(self):
        rows = [dict(r) for r in self.candidate_rows]
        rows[0]["title_ID"] = "Question_NotExists"
        self.assertExportError(
            lambda: ecw.build_questions(self.score_rows, self.relation_rows, rows),
            "候选异常题清单引用了不存在的题目",
        )

    def test_candidate_duplicate_title(self):
        rows = [dict(r) for r in self.candidate_rows]
        rows[1] = dict(rows[0])
        self.assertExportError(
            lambda: ecw.build_questions(self.score_rows, self.relation_rows, rows),
            "题目重复",
        )

    def test_candidate_hit_count_mismatch(self):
        rows = [dict(r) for r in self.candidate_rows]
        rows[0]["命中判据数"] = str(int(rows[0]["命中判据数"]) + 1)
        self.assertExportError(
            lambda: ecw.build_questions(self.score_rows, self.relation_rows, rows),
            "命中判据数",
        )

    def test_candidate_count_mismatch(self):
        rows = [dict(r) for r in self.candidate_rows][:-1]
        self.assertExportError(
            lambda: ecw.build_questions(self.score_rows, self.relation_rows, rows),
            "候选需复核题目数",
        )

    def test_question_without_any_knowledge_relation(self):
        from unittest import mock

        target = self.score_rows[0]["title_ID"]
        rows = [r for r in self.relation_rows if r["title_ID"] != target]
        main_count = len({(r["title_ID"], r["knowledge"]) for r in rows})
        sub_count = len({(r["title_ID"], r["sub_knowledge"]) for r in rows})
        all_count = len(
            {(r["title_ID"], r["knowledge"]) for r in rows}
            | {(r["title_ID"], r["sub_knowledge"]) for r in rows}
        )
        # 放宽脚本内置计数期望，只验证“题目缺少知识点关系”这条校验
        patched = dict(ecw.EXPECTED)
        patched.update({"main_relations": main_count, "sub_relations": sub_count, "relations": all_count})
        with mock.patch.object(ecw, "EXPECTED", patched):
            self.assertExportError(
                lambda: ecw.build_questions(self.score_rows, rows, self.candidate_rows),
                "没有任何知识点关系",
            )

    def test_read_csv_errors(self):
        with tempfile.TemporaryDirectory(prefix="c_export_csv_") as tmp:
            tmp_path = Path(tmp)
            self.assertExportError(
                lambda: ecw.read_csv("缺失", tmp_path / "none.csv", ["title_ID"]),
                "输入文件不存在",
            )
            bad_fields = tmp_path / "bad_fields.csv"
            write_csv(bad_fields, ["x"], [["1"]])
            self.assertExportError(
                lambda: ecw.read_csv("坏字段", bad_fields, ["title_ID"]),
                "缺少字段",
            )
            empty_value = tmp_path / "empty.csv"
            write_csv(empty_value, ["title_ID", "full_score"], [["q1", " "]])
            self.assertExportError(
                lambda: ecw.read_csv("空值", empty_value, ["title_ID", "full_score"]),
                "为空",
            )
            no_rows = tmp_path / "no_rows.csv"
            write_csv(no_rows, ["title_ID", "full_score"], [])
            self.assertExportError(
                lambda: ecw.read_csv("空表", no_rows, ["title_ID", "full_score"]),
                "没有数据行",
            )

    def test_build_reference_rejects_wrong_audit(self):
        raw = read_json(ecw.METRICS_FILE)
        raw["records_after_all_filters"] = 231811
        with tempfile.TemporaryDirectory(prefix="c_export_ref_") as tmp:
            wrong = Path(tmp) / "metrics.json"
            wrong.write_text(json.dumps(raw, ensure_ascii=False), encoding="utf-8")
            old = ecw.METRICS_FILE
            ecw.METRICS_FILE = wrong
            try:
                self.assertExportError(ecw.build_reference, "231805")
            finally:
                ecw.METRICS_FILE = old


class PayloadValidationAndAtomicWriteTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls._tmp = tempfile.TemporaryDirectory(prefix="c_export_val_")
        cls.out = Path(cls._tmp.name) / "data"
        ecw.export(cls.out)
        cls.questions = read_json(cls.out / "c_questions.json")
        cls.relations = read_json(cls.out / "question_knowledge.json")

    @classmethod
    def tearDownClass(cls):
        cls._tmp.cleanup()

    def copy_payloads(self):
        return json.loads(json.dumps(self.questions)), json.loads(json.dumps(self.relations))

    def assertExportError(self, fn, message_part: str):
        with self.assertRaises(ecw.ExportError) as ctx:
            fn()
        self.assertIn(message_part, str(ctx.exception))

    def test_validate_real_payloads_pass(self):
        ecw.validate_payloads(self.questions, self.relations)

    def test_validate_rejects_missing_and_extra_top_level_fields(self):
        q, r = self.copy_payloads()
        del q["counts"]
        self.assertExportError(lambda: ecw.validate_payloads(q, r), "顶层字段")
        q, r = self.copy_payloads()
        q["extra_field"] = 1
        self.assertExportError(lambda: ecw.validate_payloads(q, r), "顶层字段")

    def test_validate_rejects_bad_metadata(self):
        q, r = self.copy_payloads()
        q["schema_version"] = "2.0"
        self.assertExportError(lambda: ecw.validate_payloads(q, r), "schema_version")
        q, r = self.copy_payloads()
        q["is_fixture"] = True
        self.assertExportError(lambda: ecw.validate_payloads(q, r), "is_fixture")
        q, r = self.copy_payloads()
        q["timezone"] = "UTC"
        self.assertExportError(lambda: ecw.validate_payloads(q, r), "timezone")

    def test_validate_rejects_bad_questions(self):
        q, r = self.copy_payloads()
        q["questions"] = q["questions"][:-1]
        self.assertExportError(lambda: ecw.validate_payloads(q, r), "questions 数量")
        q, r = self.copy_payloads()
        q["questions"][0]["full_score"] = 0
        self.assertExportError(lambda: ecw.validate_payloads(q, r), "full_score")
        q, r = self.copy_payloads()
        q["questions"][0]["full_score"] = float("nan")
        self.assertExportError(lambda: ecw.validate_payloads(q, r), "非有限数值")
        q, r = self.copy_payloads()
        q["questions"][0]["main_knowledge_ids"] = []
        self.assertExportError(lambda: ecw.validate_payloads(q, r), "缺少主知识点关系")
        q, r = self.copy_payloads()
        q["questions"][1]["title_ID"] = q["questions"][0]["title_ID"]
        self.assertExportError(lambda: ecw.validate_payloads(q, r), "title_ID 重复")

    def test_validate_rejects_bad_relations(self):
        q, r = self.copy_payloads()
        r["question_knowledge"] = r["question_knowledge"][:-1]
        self.assertExportError(lambda: ecw.validate_payloads(q, r), "question_knowledge 数量")
        q, r = self.copy_payloads()
        r["question_knowledge"][0], r["question_knowledge"][1] = r["question_knowledge"][1], r["question_knowledge"][0]
        self.assertExportError(lambda: ecw.validate_payloads(q, r), "排序")
        q, r = self.copy_payloads()
        r["question_knowledge"][1] = dict(r["question_knowledge"][0])
        self.assertExportError(lambda: ecw.validate_payloads(q, r), "重复组合")
        q, r = self.copy_payloads()
        r["question_knowledge"][0]["title_ID"] = "Question_NotExists"
        # 替换首项会破坏排序，先重新排序再验证外键
        r["question_knowledge"].sort(key=lambda x: (x["title_ID"], x["knowledge_id"]))
        self.assertExportError(lambda: ecw.validate_payloads(q, r), "不存在的题目")
        q, r = self.copy_payloads()
        r["question_knowledge"][0]["knowledge_id"] = ""
        self.assertExportError(lambda: ecw.validate_payloads(q, r), "空 knowledge_id")

    def test_write_json_atomic_preserves_existing_on_failure(self):
        with tempfile.TemporaryDirectory(prefix="c_export_atomic_") as tmp:
            target = Path(tmp) / "out.json"
            target.write_text('{"old": true}\n', encoding="utf-8")
            with self.assertRaises(ValueError):
                ecw.write_json_atomic(target, {"bad": float("nan")})
            self.assertEqual(target.read_text(encoding="utf-8"), '{"old": true}\n')
            self.assertEqual(list(Path(tmp).glob("*.tmp")), [])
            ecw.write_json_atomic(target, {"ok": 1, "text": "中文"})
            self.assertEqual(read_json(target), {"ok": 1, "text": "中文"})
            self.assertEqual(list(Path(tmp).glob("*.tmp")), [])
            self.assertIn("中文", target.read_text(encoding="utf-8"))

    def test_cli_writes_to_custom_out_dir(self):
        with tempfile.TemporaryDirectory(prefix="c_export_cli_") as tmp:
            code = ecw.main(["--out-dir", tmp])
            self.assertEqual(code, 0)
            self.assertTrue((Path(tmp) / "c_questions.json").is_file())
            self.assertTrue((Path(tmp) / "question_knowledge.json").is_file())
            payload = read_json(Path(tmp) / "c_questions.json")
            self.assertEqual(payload["counts"]["questions"], 38)


if __name__ == "__main__":
    unittest.main()
