# -*- coding: utf-8 -*-
"""导出 C 模块网页静态题目数据（数据契约 v1）。

只读取 outputs/c_questions 下已审计的中间文件：
    intermediate/每题唯一分值表.csv       38 道唯一题目的满分
    intermediate/题目知识点关系表.csv     44 行关系（主关系 43 条 + 子关系 44 条）
    tables/候选异常题清单.csv             仅作“候选需复核”标记，不代表不合理题目
    audit/question_analysis_metrics.json  C 全周期汇总（仅作参考展示，不替代前端动态计算）

输出：
    frontend/public/data/c_questions.json      题目元数据、短编号、知识点关系与候选需复核标记
    frontend/public/data/question_knowledge.json 题目-知识点关系（主、子关系均显式列出）

本脚本不读取原始日志、不重新执行清洗、不计算动态指标，也不导出学生和事件。
短编号（Q01..Q38）只用于界面显示，组件与接口之间一律传递完整 title_ID。
"""
from __future__ import annotations

import argparse
import csv
import json
import os
import sys
from datetime import datetime, timezone
from decimal import Decimal, InvalidOperation
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[1]
C_DIR = ROOT / "outputs" / "c_questions"
FULL_SCORE_FILE = C_DIR / "intermediate" / "每题唯一分值表.csv"
RELATION_FILE = C_DIR / "intermediate" / "题目知识点关系表.csv"
CANDIDATE_FILE = C_DIR / "tables" / "候选异常题清单.csv"
METRICS_FILE = C_DIR / "audit" / "question_analysis_metrics.json"
DEFAULT_OUT_DIR = ROOT / "frontend" / "public" / "data"

SCHEMA_VERSION = "1.0"
TIMEZONE = "Asia/Shanghai"
GENERATOR = "scripts/export_c_web.py"

EXPECTED = {
    "questions": 38,
    "main_relations": 43,
    "sub_relations": 44,
    "relations": 87,
    "review_candidates": 8,
}

REFERENCE_FIELDS = [
    "raw_records",
    "records_after_all_filters",
    "duplicates_removed",
    "unknown_state_records",
    "class_repaired_records",
    "unmatched_student_records",
    "invalid_score_records",
    "timestamp_tie_pairs",
    "unique_questions",
    "questions_with_multiple_knowledge",
    "student_question_pairs",
    "students_in_pairs",
    "overall_first_accuracy",
    "overall_final_accuracy",
    "overall_final_score_rate",
    "retry_resolved_share",
    "mean_attempts_per_pair",
    "median_attempts_per_pair",
    "max_attempts_per_pair",
    "time_min_cst",
    "time_max_cst",
    "candidate_questions",
]

TOP_LEVEL_FIELDS = {
    "schema_version",
    "is_fixture",
    "timezone",
    "generated_at",
    "generator",
    "source",
    "counts",
    "full_period_reference",
    "questions",
}


class ExportError(RuntimeError):
    """C 模块网页数据导出或校验失败。"""


def fail(message: str) -> None:
    raise ExportError(message)


def read_csv(name: str, path: Path, required_fields: list[str]) -> list[dict[str, str]]:
    """读取 UTF-8-SIG CSV，检查字段存在且值非空。"""
    if not path.is_file():
        fail(f"输入文件不存在：{path}")
    with path.open("r", encoding="utf-8-sig", newline="") as handle:
        reader = csv.DictReader(handle)
        fields = reader.fieldnames or []
        missing = [field for field in required_fields if field not in fields]
        if missing:
            fail(f"{name} 缺少字段：{missing}；实际字段：{fields}")
        rows: list[dict[str, str]] = []
        for line_number, row in enumerate(reader, start=2):
            record: dict[str, str] = {}
            for field in required_fields:
                raw = row.get(field)
                if raw is None:
                    fail(f"{name}:{line_number} 缺少字段 {field}")
                value = raw.strip()
                if not value:
                    fail(f"{name}:{line_number} 字段 {field} 为空")
                record[field] = value
            rows.append(record)
    if not rows:
        fail(f"{name} 没有数据行")
    print(f"[read] {name}: {len(rows)} 行")
    return rows


def parse_full_score(title_id: str, raw: str) -> int | float:
    """把满分解析为有限正数；整数保持 int，便于稳定 JSON 输出。"""
    try:
        value = Decimal(raw)
    except InvalidOperation:
        fail(f"{title_id} 的 full_score 不是数字：{raw!r}")
    if not value.is_finite() or value <= 0:
        fail(f"{title_id} 的 full_score 必须为有限正数：{raw!r}")
    if value == value.to_integral_value():
        return int(value)
    return float(value)


def build_questions(
    score_rows: list[dict[str, str]],
    relation_rows: list[dict[str, str]],
    candidate_rows: list[dict[str, str]],
) -> tuple[list[dict[str, Any]], list[dict[str, str]]]:
    scores: dict[str, int | float] = {}
    for row in score_rows:
        title_id = row["title_ID"]
        if title_id in scores:
            fail(f"每题唯一分值表中题目重复：{title_id}")
        scores[title_id] = parse_full_score(title_id, row["full_score"])

    if len(scores) != EXPECTED["questions"]:
        fail(f"唯一题目数量为 {len(scores)}，期望 {EXPECTED['questions']}")

    main_by_title: dict[str, set[str]] = {}
    sub_by_title: dict[str, set[str]] = {}
    main_relation_keys: set[tuple[str, str]] = set()
    sub_relation_keys: set[tuple[str, str]] = set()

    for row in relation_rows:
        title_id = row["title_ID"]
        main_id = row["knowledge"]
        sub_id = row["sub_knowledge"]
        if title_id not in scores:
            fail(f"题目知识点关系表引用了不存在的题目：{title_id}")
        main_relation_keys.add((title_id, main_id))
        sub_relation_keys.add((title_id, sub_id))
        main_by_title.setdefault(title_id, set()).add(main_id)
        sub_by_title.setdefault(title_id, set()).add(sub_id)

    all_relation_keys = main_relation_keys | sub_relation_keys
    if len(main_relation_keys) != EXPECTED["main_relations"]:
        fail(f"主知识点关系去重后为 {len(main_relation_keys)}，期望 {EXPECTED['main_relations']}")
    if len(sub_relation_keys) != EXPECTED["sub_relations"]:
        fail(f"子知识点关系去重后为 {len(sub_relation_keys)}，期望 {EXPECTED['sub_relations']}")
    if len(all_relation_keys) != EXPECTED["relations"]:
        fail(f"题目-知识点关系去重后为 {len(all_relation_keys)}，期望 {EXPECTED['relations']}")

    missing_relation = sorted(set(scores) - set(main_by_title))
    if missing_relation:
        fail(f"以下题目没有任何知识点关系：{missing_relation}")

    candidates: dict[str, dict[str, Any]] = {}
    for row in candidate_rows:
        title_id = row["title_ID"]
        if title_id not in scores:
            fail(f"候选异常题清单引用了不存在的题目：{title_id}")
        if title_id in candidates:
            fail(f"候选异常题清单中题目重复：{title_id}")
        criteria = [item.strip() for item in row["判据"].split("、") if item.strip()]
        hit_count = int(row["命中判据数"])
        if hit_count != len(criteria):
            fail(
                f"{title_id} 命中判据数 {hit_count} 与判据列表长度 {len(criteria)} 不一致"
            )
        candidates[title_id] = {"flagged": True, "hit_count": hit_count, "criteria": criteria}

    if len(candidates) != EXPECTED["review_candidates"]:
        fail(
            f"候选需复核题目数为 {len(candidates)}，期望 {EXPECTED['review_candidates']}"
        )

    sorted_titles = sorted(scores)
    questions: list[dict[str, Any]] = []
    for index, title_id in enumerate(sorted_titles, start=1):
        main_ids = sorted(main_by_title.get(title_id, set()))
        sub_ids = sorted(sub_by_title.get(title_id, set()))
        questions.append(
            {
                "title_ID": title_id,
                "short_id": f"Q{index:02d}",
                "full_score": scores[title_id],
                "main_knowledge_ids": main_ids,
                "sub_knowledge_ids": sub_ids,
                "knowledge_ids": sorted(set(main_ids) | set(sub_ids)),
                "candidate_review": candidates.get(
                    title_id, {"flagged": False, "hit_count": 0, "criteria": []}
                ),
            }
        )

    if len({item["short_id"] for item in questions}) != len(questions):
        fail("short_id 存在重复")

    relations = [
        {"title_ID": title_id, "knowledge_id": knowledge_id}
        for title_id, knowledge_id in sorted(all_relation_keys)
    ]
    print(
        "[build] questions: "
        f"{len(questions)}（main_relations={len(main_relation_keys)}, "
        f"sub_relations={len(sub_relation_keys)}, candidates={len(candidates)}）"
    )
    return questions, relations


def build_reference() -> dict[str, Any]:
    """读取 C 全周期审计汇总，仅保留展示/对账需要的参考字段。"""
    if not METRICS_FILE.is_file():
        fail(f"缺少 C 审计汇总：{METRICS_FILE}")
    raw = json.loads(METRICS_FILE.read_text(encoding="utf-8"))
    if not isinstance(raw, dict):
        fail("question_analysis_metrics.json 顶层必须为对象")
    reference = {field: raw[field] for field in REFERENCE_FIELDS if field in raw}
    if reference.get("records_after_all_filters") != 231805:
        fail("C 全周期有效提交数不是预期的 231805，请确认审计文件版本")
    if reference.get("unknown_state_records") != 6:
        fail("C 未知状态记录数不是预期的 6，请确认审计文件版本")
    return reference


def _finite_numbers(value: Any, path: str = "$") -> None:
    if isinstance(value, float):
        if value != value or value in (float("inf"), float("-inf")):
            fail(f"{path} 出现非有限数值")
    elif isinstance(value, dict):
        for key, item in value.items():
            _finite_numbers(item, f"{path}.{key}")
    elif isinstance(value, list):
        for index, item in enumerate(value):
            _finite_numbers(item, f"{path}[{index}]")


def validate_payloads(questions_payload: dict[str, Any], relations_payload: dict[str, Any]) -> None:
    if set(questions_payload) != TOP_LEVEL_FIELDS:
        fail(
            "c_questions.json 顶层字段不符合契约："
            f"缺少={sorted(TOP_LEVEL_FIELDS - set(questions_payload))}，"
            f"多出={sorted(set(questions_payload) - TOP_LEVEL_FIELDS)}"
        )
    if questions_payload["schema_version"] != SCHEMA_VERSION:
        fail(f"schema_version 必须为 {SCHEMA_VERSION}")
    if questions_payload["is_fixture"] is not False:
        fail("is_fixture 必须为 false")
    if questions_payload["timezone"] != TIMEZONE:
        fail(f"timezone 必须为 {TIMEZONE}")

    questions = questions_payload["questions"]
    if len(questions) != EXPECTED["questions"]:
        fail(f"questions 数量 {len(questions)} != {EXPECTED['questions']}")
    title_ids = [item["title_ID"] for item in questions]
    if len(set(title_ids)) != len(title_ids):
        fail("questions 中 title_ID 重复")
    for item in questions:
        if not isinstance(item["full_score"], (int, float)) or item["full_score"] <= 0:
            fail(f"{item['title_ID']} 的 full_score 非法")
        if not item["main_knowledge_ids"]:
            fail(f"{item['title_ID']} 缺少主知识点关系")

    relations = relations_payload["question_knowledge"]
    if len(relations) != EXPECTED["relations"]:
        fail(f"question_knowledge 数量 {len(relations)} != {EXPECTED['relations']}")
    keys = [(item["title_ID"], item["knowledge_id"]) for item in relations]
    if len(set(keys)) != len(keys):
        fail("question_knowledge 存在重复组合")
    if keys != sorted(keys):
        fail("question_knowledge 未按 (title_ID, knowledge_id) 排序")
    known = set(title_ids)
    for title_id, knowledge_id in keys:
        if title_id not in known:
            fail(f"question_knowledge 引用了不存在的题目：{title_id}")
        if not knowledge_id:
            fail("question_knowledge 存在空 knowledge_id")

    _finite_numbers(questions_payload)
    _finite_numbers(relations_payload)


def write_json_atomic(path: Path, payload: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    text = json.dumps(payload, ensure_ascii=False, indent=2, allow_nan=False) + "\n"
    tmp = path.with_name(path.name + ".tmp")
    tmp.write_text(text, encoding="utf-8")
    os.replace(tmp, path)


def export(
    out_dir: Path = DEFAULT_OUT_DIR,
    full_score_file: Path = FULL_SCORE_FILE,
    relation_file: Path = RELATION_FILE,
    candidate_file: Path = CANDIDATE_FILE,
) -> dict[str, Any]:
    score_rows = read_csv(
        "每题唯一分值表.csv", full_score_file, ["title_ID", "full_score"]
    )
    relation_rows = read_csv(
        "题目知识点关系表.csv", relation_file, ["title_ID", "knowledge", "sub_knowledge"]
    )
    candidate_rows = read_csv(
        "候选异常题清单.csv", candidate_file, ["title_ID", "命中判据数", "判据"]
    )

    questions, relations = build_questions(score_rows, relation_rows, candidate_rows)
    generated_at = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")

    questions_payload = {
        "schema_version": SCHEMA_VERSION,
        "is_fixture": False,
        "timezone": TIMEZONE,
        "generated_at": generated_at,
        "generator": GENERATOR,
        "source": {
            "full_score_table": "outputs/c_questions/intermediate/每题唯一分值表.csv",
            "knowledge_relation_table": "outputs/c_questions/intermediate/题目知识点关系表.csv",
            "candidate_table": "outputs/c_questions/tables/候选异常题清单.csv",
            "metrics_audit": "outputs/c_questions/audit/question_analysis_metrics.json",
            "note": "静态导出；动态指标由前端按 Scope 与截止时刻计算，不以全周期汇总替代。",
        },
        "counts": {
            "questions": len(questions),
            "main_relations": sum(len(item["main_knowledge_ids"]) for item in questions),
            "sub_relations": sum(len(item["sub_knowledge_ids"]) for item in questions),
            "relations": len(relations),
            "review_candidates": sum(1 for item in questions if item["candidate_review"]["flagged"]),
        },
        "full_period_reference": build_reference(),
        "questions": questions,
    }
    relations_payload = {
        "schema_version": SCHEMA_VERSION,
        "is_fixture": False,
        "timezone": TIMEZONE,
        "generated_at": generated_at,
        "generator": GENERATOR,
        "counts": {
            "relations": len(relations),
            "main_relations": questions_payload["counts"]["main_relations"],
            "sub_relations": questions_payload["counts"]["sub_relations"],
        },
        "question_knowledge": relations,
    }

    validate_payloads(questions_payload, relations_payload)

    write_json_atomic(out_dir / "c_questions.json", questions_payload)
    write_json_atomic(out_dir / "question_knowledge.json", relations_payload)
    return {
        "questions": questions_payload,
        "relations": relations_payload,
        "out_dir": out_dir,
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="导出 C 模块网页静态题目数据")
    parser.add_argument("--out-dir", default=str(DEFAULT_OUT_DIR), help="输出目录")
    args = parser.parse_args(argv)
    result = export(Path(args.out_dir))
    counts = result["questions"]["counts"]
    print("C 网页题目数据导出完成：", result["out_dir"])
    print(
        "题目：", counts["questions"],
        "| 主关系：", counts["main_relations"],
        "| 子关系：", counts["sub_relations"],
        "| 关系合计：", counts["relations"],
        "| 候选需复核：", counts["review_candidates"],
    )
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except ExportError as error:
        print(f"[export_c_web] 失败：{error}", file=sys.stderr)
        sys.exit(1)
