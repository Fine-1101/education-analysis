# -*- coding: utf-8 -*-
"""C 模块网页指标 Python 独立复算与验收基准生成。

用途：
1. 从 A 的九字段去重日志 outputs/a_students/records_deduplicated.csv 独立复算 C 口径
   （不读取前端 events.json 的计算结果，也不复用 questionMetrics.js 的代码）。
2. 校验复算结果与既有 C 审计产物一致：
   - outputs/c_questions/audit/question_analysis_metrics.json（全周期汇总）
   - outputs/c_questions/tables/题目指标表.csv（全周期逐题指标，4 位小数）
   - outputs/c_questions/intermediate/学生题目作答汇总.csv（全周期 50,482 个学生×题目组合）
3. 生成前端验收测试使用的期望文件 outputs/c_questions/web/verify_expected.json，
   覆盖全周期（全部/班级/单个学生）、三个历史截止日、截止边界与无事件时刻。

用法：
    python scripts/verify_c_web.py
"""
from __future__ import annotations

import csv
import hashlib
import json
import math
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[1]
RECORDS_FILE = ROOT / "outputs/a_students/records_deduplicated.csv"
STUDENTS_FILE = ROOT / "frontend/public/data/a_students.json"
QUESTIONS_FILE = ROOT / "frontend/public/data/c_questions.json"
DAILY_FILE = ROOT / "frontend/public/data/events_daily.json"
C_AUDIT_DIR = ROOT / "outputs/c_questions"
METRICS_AUDIT_FILE = C_AUDIT_DIR / "audit/question_analysis_metrics.json"
QUESTION_TABLE_FILE = C_AUDIT_DIR / "tables/题目指标表.csv"
PAIR_TABLE_FILE = C_AUDIT_DIR / "intermediate/学生题目作答汇总.csv"
OUT_DIR = C_AUDIT_DIR / "web"
OUT_EXPECTED = OUT_DIR / "verify_expected.json"
OUT_REPORT = OUT_DIR / "verify_c_web_report.md"

BJ = timezone(timedelta(hours=8))
TOLERANCE = 1e-9

VALID_STATES = {
    "Absolutely_Correct", "Partially_Correct", "Absolutely_Error",
    *[f"Error{i}" for i in range(1, 10)],
}
CORRECT_STATE = "Absolutely_Correct"


class VerifyError(RuntimeError):
    pass


def fail(message: str) -> None:
    raise VerifyError(message)


def read_json(path: Path) -> Any:
    return json.loads(path.read_text(encoding="utf-8"))


def sha256_of(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def bj_day_end(date_text: str) -> int:
    """北京时间自然日结束时刻（下一日 00:00:00 的 Unix 秒减 1）。"""
    start = int(datetime.strptime(date_text, "%Y-%m-%d").replace(tzinfo=BJ).timestamp())
    return start + 86400 - 1


def bj_text(time_sec: int) -> str:
    return datetime.fromtimestamp(time_sec, tz=BJ).strftime("%Y-%m-%d %H:%M:%S")


def num_text(value: float | int) -> str:
    """规范化数值文本，供 JS/Python 两端生成一致的摘要。"""
    number = float(value)
    if number.is_integer():
        return str(int(number))
    return repr(number)


def load_records(student_ids: set[str]) -> tuple[list[tuple], int]:
    """读取去重日志；按学生表过滤（与 B 事件包一致），返回紧凑记录与剔除数。"""
    records: list[tuple] = []
    excluded = 0
    with RECORDS_FILE.open("r", encoding="utf-8-sig", newline="") as handle:
        reader = csv.DictReader(handle)
        for row in reader:
            student_id = (row.get("student_ID") or "").strip()
            if student_id not in student_ids:
                excluded += 1
                continue
            title_id = (row.get("title_ID") or "").strip()
            state = (row.get("state") or "").strip() or None
            source_file = (row.get("source_file") or "").strip()
            try:
                index_value = int(float((row.get("index") or "").strip()))
            except ValueError:
                index_value = None
            try:
                time_value: float | None = float((row.get("time") or "").strip())
            except ValueError:
                time_value = None
            try:
                score_value: float | None = float((row.get("score") or "").strip())
            except ValueError:
                score_value = None
            records.append((student_id, title_id, time_value, state, score_value, source_file, index_value))
    return records, excluded


def fresh_pair() -> dict[str, Any]:
    return {
        "attempts": 0,
        "first": None, "first_tie": 0,
        "latest": None, "latest_tie": 0,
    }


def prefer(candidate: dict[str, Any], current: dict[str, Any]) -> bool:
    if candidate["score"] != current["score"]:
        return candidate["score"] > current["score"]
    if candidate["source_file"] != current["source_file"]:
        return candidate["source_file"] < current["source_file"]
    if candidate["source_row"] != current["source_row"]:
        return candidate["source_row"] < current["source_row"]
    if candidate["event_id"] != current["event_id"]:
        return candidate["event_id"] < current["event_id"]
    return False


def public_record(entry: dict[str, Any]) -> dict[str, Any]:
    return {
        "event_id": entry["event_id"],
        "time": entry["time"],
        "state": entry["state"],
        "score": entry["score"],
        "score_rate": entry["score_rate"],
        "correct": entry["correct"],
        "source_file": entry["source_file"],
        "source_row": entry["source_row"],
    }


def compute(
    records: list[tuple],
    full_scores: dict[str, float],
    student_ids: set[str],
    title_ids: set[str],
    cutoff: int,
) -> dict[str, Any]:
    quality = {
        "input_events": len(records),
        "scope_events": 0,
        "valid_events": 0,
        "excluded_unknown_state": 0,
        "excluded_invalid": 0,
        "out_of_scope_events": 0,
        "student_question_pairs": 0,
        "tie_first_pairs": 0,
        "tie_latest_pairs": 0,
    }
    pairs: dict[tuple[str, str], dict[str, Any]] = {}

    for student_id, title_id, time_val, state, score_val, source_file, index_value in records:
        if student_id not in student_ids or title_id not in title_ids:
            quality["out_of_scope_events"] += 1
            continue
        time_ok = time_val is not None and math.isfinite(time_val)
        if time_ok and time_val > cutoff:
            quality["out_of_scope_events"] += 1
            continue
        quality["scope_events"] += 1
        if not time_ok:
            quality["excluded_invalid"] += 1
            continue
        if state not in VALID_STATES:
            quality["excluded_unknown_state"] += 1
            continue
        full_score = full_scores.get(title_id)
        if full_score is None:
            quality["excluded_invalid"] += 1
            continue
        if (
            score_val is None
            or not math.isfinite(score_val)
            or score_val < 0
            or score_val > full_score
        ):
            quality["excluded_invalid"] += 1
            continue
        quality["valid_events"] += 1

        source_row = index_value + 1 if index_value is not None else 0
        candidate = {
            "time": time_val,
            "state": state,
            "score": score_val,
            "score_rate": score_val / full_score,
            "correct": state == CORRECT_STATE,
            "event_id": f"{source_file}:{source_row}" if index_value is not None else None,
            "source_file": source_file,
            "source_row": source_row,
        }
        key = (student_id, title_id)
        pair = pairs.get(key)
        if pair is None:
            pair = fresh_pair()
            pairs[key] = pair
        pair["attempts"] += 1
        if pair["first"] is None or time_val < pair["first"]["time"]:
            pair["first"] = candidate
            pair["first_tie"] = 1
        elif time_val == pair["first"]["time"]:
            pair["first_tie"] += 1
            if prefer(candidate, pair["first"]):
                pair["first"] = candidate
        if pair["latest"] is None or time_val > pair["latest"]["time"]:
            pair["latest"] = candidate
            pair["latest_tie"] = 1
        elif time_val == pair["latest"]["time"]:
            pair["latest_tie"] += 1
            if prefer(candidate, pair["latest"]):
                pair["latest"] = candidate

    sorted_keys = sorted(pairs)
    student_question_metrics: list[dict[str, Any]] = []
    by_title: dict[str, list[dict[str, Any]]] = {}
    digest_lines: list[str] = []
    for key in sorted_keys:
        student_id, title_id = key
        pair = pairs[key]
        first, latest = pair["first"], pair["latest"]
        tie_first = pair["first_tie"] > 1
        tie_latest = pair["latest_tie"] > 1
        if tie_first:
            quality["tie_first_pairs"] += 1
        if tie_latest:
            quality["tie_latest_pairs"] += 1
        entry = {
            "student_ID": student_id,
            "title_ID": title_id,
            "attempts": pair["attempts"],
            "first": public_record(first),
            "latest": public_record(latest),
            "tie_first": tie_first,
            "tie_latest": tie_latest,
        }
        student_question_metrics.append(entry)
        by_title.setdefault(title_id, []).append(entry)
        digest_lines.append(
            "\t".join(
                [
                    student_id,
                    title_id,
                    str(pair["attempts"]),
                    num_text(first["time"]),
                    str(first["state"]),
                    num_text(first["score"]),
                    num_text(latest["time"]),
                    str(latest["state"]),
                    num_text(latest["score"]),
                ]
            )
        )

    quality["student_question_pairs"] = len(student_question_metrics)

    scope_titles = sorted(title_ids & set(full_scores))
    question_metrics: list[dict[str, Any]] = []
    for title_id in scope_titles:
        entries = by_title.get(title_id, [])
        participants = len(entries)
        first_correct = sum(1 for item in entries if item["first"]["correct"])
        latest_correct = sum(1 for item in entries if item["latest"]["correct"])
        latest_rate_sum = sum(item["latest"]["score_rate"] for item in entries)
        submissions = sum(item["attempts"] for item in entries)
        question_metrics.append(
            {
                "title_ID": title_id,
                "participants": participants,
                "submission_count": submissions,
                "first_accuracy": first_correct / participants if participants else None,
                "latest_accuracy": latest_correct / participants if participants else None,
                "mean_latest_score_rate": latest_rate_sum / participants if participants else None,
                "mean_attempts": submissions / participants if participants else None,
            }
        )

    pair_count = len(student_question_metrics)
    total_attempts = sum(item["attempts"] for item in student_question_metrics)
    first_correct_total = sum(1 for item in student_question_metrics if item["first"]["correct"])
    latest_correct_total = sum(1 for item in student_question_metrics if item["latest"]["correct"])
    latest_rate_total = sum(item["latest"]["score_rate"] for item in student_question_metrics)
    summary = {
        "student_question_pairs": pair_count,
        "valid_events": total_attempts,
        "overall_first_accuracy": first_correct_total / pair_count if pair_count else None,
        "overall_latest_accuracy": latest_correct_total / pair_count if pair_count else None,
        "overall_latest_score_rate": latest_rate_total / pair_count if pair_count else None,
        "mean_attempts_per_pair": total_attempts / pair_count if pair_count else None,
    }

    if quality["input_events"] != quality["scope_events"] + quality["out_of_scope_events"]:
        fail("质量不变量失败：input_events != scope + out_of_scope")
    if (
        quality["scope_events"]
        != quality["valid_events"] + quality["excluded_unknown_state"] + quality["excluded_invalid"]
    ):
        fail("质量不变量失败：scope_events != valid + excluded")
    if total_attempts != quality["valid_events"]:
        fail("质量不变量失败：valid_events != 组合尝试数之和")
    if pair_count != len(pairs):
        fail("质量不变量失败：pairs 数量不一致")

    digest = hashlib.sha256("\n".join(digest_lines).encode("utf-8")).hexdigest() if digest_lines else ""
    return {
        "questionMetrics": question_metrics,
        "summary": summary,
        "quality": quality,
        "pair_digest": digest,
        "sample_records": student_question_metrics[:3],
        "pairs": pairs,
    }


def check_close(label: str, left: float | None, right: float | None, tolerance: float = TOLERANCE) -> None:
    if left is None or right is None:
        if left is not right and left != right:
            fail(f"{label} 不匹配：{left} vs {right}")
        return
    if abs(left - right) > tolerance:
        fail(f"{label} 不匹配：复算 {left} vs 参考 {right}")


def validate_against_audit(full: dict[str, Any], full_scores: dict[str, float]) -> dict[str, Any]:
    """将全周期复算结果与既有 C 审计产物逐项核对。"""
    audit = read_json(METRICS_AUDIT_FILE)
    quality = full["quality"]
    summary = full["summary"]

    if quality["valid_events"] != audit["records_after_all_filters"]:
        fail(f"全周期有效事件 {quality['valid_events']} != 审计 {audit['records_after_all_filters']}")
    if quality["excluded_unknown_state"] != audit["unknown_state_records"]:
        fail("未知状态记录数与审计不一致")
    if quality["student_question_pairs"] != audit["student_question_pairs"]:
        fail("学生×题目组合数与审计不一致")
    if summary["student_question_pairs"] != audit["student_question_pairs"]:
        fail("summary 组合数与审计不一致")
    students_in_pairs = len({key[0] for key in full["pairs"]})
    if students_in_pairs != audit["students_in_pairs"]:
        fail(f"有作答学生数 {students_in_pairs} != 审计 {audit['students_in_pairs']}")
    if len(full["questionMetrics"]) != audit["unique_questions"]:
        fail("题目数量与审计不一致")

    check_close("overall_first_accuracy", summary["overall_first_accuracy"], audit["overall_first_accuracy"])
    check_close("overall_latest_accuracy", summary["overall_latest_accuracy"], audit["overall_final_accuracy"])
    check_close(
        "overall_latest_score_rate",
        summary["overall_latest_score_rate"],
        audit["overall_final_score_rate"],
    )
    check_close("mean_attempts_per_pair", summary["mean_attempts_per_pair"], audit["mean_attempts_per_pair"])

    # 与题目指标表（4 位小数）逐题核对。
    metrics_by_title = {item["title_ID"]: item for item in full["questionMetrics"]}
    with QUESTION_TABLE_FILE.open("r", encoding="utf-8-sig", newline="") as handle:
        table_rows = list(csv.DictReader(handle))
    if len(table_rows) != len(metrics_by_title):
        fail("题目指标表行数与复算题目数不一致")
    field_map = {
        "participants": "participating_students",
        "first_accuracy": "first_accuracy",
        "latest_accuracy": "final_accuracy",
        "mean_attempts": "mean_attempts",
        "mean_latest_score_rate": "mean_final_score_rate",
        "submission_count": "submission_count",
    }
    checked = 0
    for row in table_rows:
        title_id = row["title_ID"].strip()
        metric = metrics_by_title.get(title_id)
        if metric is None:
            fail(f"题目指标表中的题目不在复算结果中：{title_id}")
        if abs(full_scores[title_id] - float(row["full_score"])) > TOLERANCE:
            fail(f"{title_id} 满分与题目指标表不一致")
        for field, column in field_map.items():
            expected = float(row[column])
            actual = metric[field]
            if actual is None:
                fail(f"{title_id}.{field} 复算为 null，期望 {expected}")
            if abs(actual - expected) > 5e-5 + 1e-12:
                fail(f"{title_id}.{field} 复算 {actual} 与题目指标表 {expected} 不一致（4 位小数）")
            checked += 1

    # 与学生题目作答汇总（50,482 个组合）逐项核对。
    pairs = full["pairs"]
    seen: set[tuple[str, str]] = set()
    with PAIR_TABLE_FILE.open("r", encoding="utf-8-sig", newline="") as handle:
        pair_rows = list(csv.DictReader(handle))
    if len(pair_rows) != len(pairs):
        fail(f"学生题目作答汇总行数 {len(pair_rows)} != 复算组合数 {len(pairs)}")
    for row in pair_rows:
        key = (row["student_ID"].strip(), row["title_ID"].strip())
        pair = pairs.get(key)
        if pair is None:
            fail(f"汇总中的组合未在复算结果中出现：{key}")
        seen.add(key)
        if pair["attempts"] != int(row["attempt_count"]):
            fail(f"{key} 尝试次数不一致：{pair['attempts']} vs {row['attempt_count']}")
        if pair["first"]["state"] != row["first_state"].strip():
            fail(f"{key} 首次状态不一致")
        if pair["latest"]["state"] != row["final_state"].strip():
            fail(f"{key} 最终状态不一致")
        check_close(f"{key} 首次得分", pair["first"]["score"], float(row["first_score"]))
        check_close(f"{key} 最终得分", pair["latest"]["score"], float(row["final_score"]))
        check_close(f"{key} 首次时间", pair["first"]["time"], float(row["first_time"]))
        check_close(f"{key} 最终时间", pair["latest"]["time"], float(row["final_time"]))
        check_close(f"{key} 首次得分率", pair["first"]["score_rate"], float(row["first_score_rate"]))
        check_close(f"{key} 最终得分率", pair["latest"]["score_rate"], float(row["final_score_rate"]))
        if pair["first"]["correct"] != (row["first_correct"].strip() == "True"):
            fail(f"{key} 首次正确判定不一致")
        if pair["latest"]["correct"] != (row["final_correct"].strip() == "True"):
            fail(f"{key} 最终正确判定不一致")
    if seen != set(pairs):
        fail("复算组合集合与汇总不一致")

    return {
        "audit_metrics_checked": True,
        "question_table_checked": len(table_rows),
        "question_table_fields_checked": checked,
        "pair_table_checked": len(pair_rows),
        "students_in_pairs": students_in_pairs,
        "comparison_notes": {
            "overall_first_accuracy": audit["overall_first_accuracy"],
            "overall_latest_accuracy": audit["overall_final_accuracy"],
            "overall_latest_score_rate": audit["overall_final_score_rate"],
            "mean_attempts_per_pair": audit["mean_attempts_per_pair"],
        },
    }


def build_cases(records: list[tuple], full_scores: dict[str, float], students: list[dict], daily: dict) -> list[dict]:
    all_student_ids = {item["student_ID"] for item in students}
    class1_ids = {item["student_ID"] for item in students if item["class_name"] == "Class1"}
    class2_ids = {item["student_ID"] for item in students if item["class_name"] == "Class2"}
    if not class1_ids or not class2_ids:
        fail("用于班级复算的 Class1/Class2 学生不在学生表中")
    single_student = "8b6d1125760bd3939b6e"
    if single_student not in all_student_ids:
        fail("用于单学生复算的示例学生不在学生表中")
    all_titles = set(full_scores)
    end_time = daily["max_event_time"]
    min_time = daily["min_event_time"]

    specs = [
        {
            "id": "full_all",
            "description": "全周期终点 · 全部学生 · 全部 38 题",
            "cutoffTime": end_time,
            "studentScope": "all",
            "studentIds": None,
            "titleIds": None,
        },
        {
            "id": "full_class1",
            "description": "全周期终点 · Class1 · 全部 38 题",
            "cutoffTime": end_time,
            "studentScope": "class:Class1",
            "studentIds": sorted(class1_ids),
            "titleIds": None,
        },
        {
            "id": "full_class2",
            "description": "全周期终点 · Class2 · 全部 38 题",
            "cutoffTime": end_time,
            "studentScope": "class:Class2",
            "studentIds": sorted(class2_ids),
            "titleIds": None,
        },
        {
            "id": "full_single_student",
            "description": f"全周期终点 · 单个学生 {single_student} · 全部 38 题",
            "cutoffTime": end_time,
            "studentScope": f"student:{single_student}",
            "studentIds": [single_student],
            "titleIds": None,
        },
        {
            "id": "history_2023_09_30",
            "description": "历史截止日 2023-09-30 结束（北京时间）· 全部学生 · 全部 38 题",
            "cutoffTime": bj_day_end("2023-09-30"),
            "studentScope": "all",
            "studentIds": None,
            "titleIds": None,
        },
        {
            "id": "history_2023_10_18_class1",
            "description": "历史截止日 2023-10-18 结束（北京时间）· Class1 · 全部 38 题",
            "cutoffTime": bj_day_end("2023-10-18"),
            "studentScope": "class:Class1",
            "studentIds": sorted(class1_ids),
            "titleIds": None,
        },
        {
            "id": "history_2023_10_18_class2",
            "description": "历史截止日 2023-10-18 结束（北京时间）· Class2 · 全部 38 题",
            "cutoffTime": bj_day_end("2023-10-18"),
            "studentScope": "class:Class2",
            "studentIds": sorted(class2_ids),
            "titleIds": None,
        },
        {
            "id": "history_2023_11_15",
            "description": "历史截止日 2023-11-15 结束（北京时间）· 全部学生 · 全部 38 题",
            "cutoffTime": bj_day_end("2023-11-15"),
            "studentScope": "all",
            "studentIds": None,
            "titleIds": None,
        },
        {
            "id": "history_2023_12_31",
            "description": "历史截止日 2023-12-31 结束（北京时间）· 全部学生 · 全部 38 题",
            "cutoffTime": bj_day_end("2023-12-31"),
            "studentScope": "all",
            "studentIds": None,
            "titleIds": None,
        },
        {
            "id": "boundary_first_event",
            "description": "截止时刻恰等于最早事件时间（包含边界）· 全部学生 · 全部 38 题",
            "cutoffTime": min_time,
            "studentScope": "all",
            "studentIds": None,
            "titleIds": None,
        },
        {
            "id": "before_first_event",
            "description": "截止时刻早于最早事件 1 秒 · 全部学生 · 全部 38 题",
            "cutoffTime": min_time - 1,
            "studentScope": "all",
            "studentIds": None,
            "titleIds": None,
        },
    ]

    cases: list[dict] = []
    for spec in specs:
        student_ids = set(spec["studentIds"]) if spec["studentIds"] is not None else set(all_student_ids)
        title_ids = set(spec["titleIds"]) if spec["titleIds"] is not None else set(all_titles)
        result = compute(records, full_scores, student_ids, title_ids, spec["cutoffTime"])
        cases.append(
            {
                "id": spec["id"],
                "description": spec["description"],
                "cutoffTime": spec["cutoffTime"],
                "cutoffLabel": bj_text(spec["cutoffTime"]),
                "studentScope": spec["studentScope"],
                "studentIds": spec["studentIds"],
                "titleIds": spec["titleIds"],
                "expected": {
                    "quality": result["quality"],
                    "summary": result["summary"],
                    "questionMetrics": result["questionMetrics"],
                    "pair_digest": result["pair_digest"],
                    "sample_records": result["sample_records"],
                },
            }
        )
        print(
            f"[case] {spec['id']}: cutoff={spec['cutoffTime']} ({bj_text(spec['cutoffTime'])}) "
            f"valid={result['quality']['valid_events']} pairs={result['quality']['student_question_pairs']} "
            f"first_acc={result['summary']['overall_first_accuracy']}"
        )
    return cases


def write_report(checks: dict[str, Any], cases: list[dict[str, Any]]) -> None:
    lines = [
        "# C 模块网页指标 Python 独立复算记录",
        "",
        f"- 复算脚本：`scripts/verify_c_web.py`",
        f"- 期望文件：`outputs/c_questions/web/verify_expected.json`",
        f"- 输入日志：`outputs/a_students/records_deduplicated.csv`（按 `frontend/public/data/a_students.json` 学生集合过滤）",
        f"- 输入日志 sha256：`{checks['records_sha256']}`",
        f"- 用于复算的记录数：{checks['records_used']}（剔除学生表外记录 {checks['records_excluded_outside_students']} 条）",
        "",
        "## 与既有 C 审计产物的一致性核对",
        "",
        f"- `question_analysis_metrics.json`：有效提交 {checks['audit']['summary']['valid_events']}、"
        f"组合 {checks['audit']['summary']['student_question_pairs']}、"
        f"有作答学生 {checks['audit']['students_in_pairs']}、未知状态 {checks['audit']['summary']['excluded_unknown_state']}。",
        f"- `题目指标表.csv`：{checks['audit']['question_table_checked']} 道题 × {len(['participants','first_accuracy','latest_accuracy','mean_attempts','mean_latest_score_rate','submission_count'])} 个字段核对通过（容差 4 位小数）。",
        f"- `学生题目作答汇总.csv`：{checks['audit']['pair_table_checked']} 个学生×题目组合的尝试次数、首次/最终状态、得分、时间、得分率与正确判定全部一致。",
        f"- 全周期汇总：首次正确率 {checks['audit']['comparison_notes']['overall_first_accuracy']:.6f}，"
        f"最终正确率 {checks['audit']['comparison_notes']['overall_latest_accuracy']:.6f}，"
        f"最终平均得分率 {checks['audit']['comparison_notes']['overall_latest_score_rate']:.6f}，"
        f"每组合平均尝试 {checks['audit']['comparison_notes']['mean_attempts_per_pair']:.4f} 次。",
        "",
        "## 生成的验收用例",
        "",
        "| 用例 | 北京时间截止 | 学生范围 | 有效事件 | 组合数 | 首次正确率 | 最近/最终正确率 | 平均尝试 | 首次同刻组合 | 最近同刻组合 |",
        "| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
    ]
    for case in cases:
        summary = case["expected"]["summary"]
        quality = case["expected"]["quality"]
        first = "无数据" if summary["overall_first_accuracy"] is None else f"{summary['overall_first_accuracy']:.6f}"
        latest = "无数据" if summary["overall_latest_accuracy"] is None else f"{summary['overall_latest_accuracy']:.6f}"
        attempts = "无数据" if summary["mean_attempts_per_pair"] is None else f"{summary['mean_attempts_per_pair']:.4f}"
        lines.append(
            f"| {case['id']} | {case['cutoffLabel']} | {case['studentScope']} | "
            f"{quality['valid_events']} | {quality['student_question_pairs']} | {first} | {latest} | {attempts} | "
            f"{quality['tie_first_pairs']} | {quality['tie_latest_pairs']} |"
        )
    lines.extend(
        [
            "",
            "说明：本复算直接读取去重日志并独立实现 C 口径（12 种有效状态、同刻取最高分、首次与最近作答），"
            "不复用前端 `questionMetrics.js` 代码；`pair_digest` 为 50,482 个组合的规范化摘要，供 Node 测试逐组合比对。",
            "",
        ]
    )
    OUT_REPORT.write_text("\n".join(lines), encoding="utf-8")


def main() -> int:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    students_payload = read_json(STUDENTS_FILE)
    students = students_payload["students"]
    student_ids = {item["student_ID"] for item in students}
    questions_payload = read_json(QUESTIONS_FILE)
    full_scores = {item["title_ID"]: float(item["full_score"]) for item in questions_payload["questions"]}
    if len(full_scores) != 38:
        fail(f"c_questions.json 题目数为 {len(full_scores)}，期望 38")
    daily = read_json(DAILY_FILE)

    records, excluded_outside = load_records(student_ids)
    if len(records) != 231811:
        fail(f"过滤后记录数为 {len(records)}，期望 231811（与 B 事件包一致）")

    all_student_ids = set(student_ids)
    all_title_ids = set(full_scores)
    full = compute(records, full_scores, all_student_ids, all_title_ids, daily["max_event_time"])
    audit_checks = validate_against_audit(full, full_scores)

    cases = build_cases(records, full_scores, students, daily)

    # 全周期用例必须与上面已核对的结果一致（同一计算，防止用例构造偏差）。
    full_case = next(case for case in cases if case["id"] == "full_all")
    if full_case["expected"]["pair_digest"] != full["pair_digest"]:
        fail("full_all 用例摘要与全周期复算不一致")

    payload = {
        "schema_version": "1.0",
        "generated_by": "scripts/verify_c_web.py",
        "generated_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "timezone": "Asia/Shanghai",
        "inputs": {
            "records": "outputs/a_students/records_deduplicated.csv",
            "records_sha256": sha256_of(RECORDS_FILE),
            "students": "frontend/public/data/a_students.json",
            "questions": "frontend/public/data/c_questions.json",
            "events_daily": "frontend/public/data/events_daily.json",
        },
        "checks": {
            "records_used": len(records),
            "records_excluded_outside_students": excluded_outside,
            "full_period": {
                "quality": full["quality"],
                "summary": full["summary"],
                "pair_digest": full["pair_digest"],
            },
            "audit": audit_checks,
        },
        "cases": cases,
    }
    OUT_EXPECTED.write_text(
        json.dumps(payload, ensure_ascii=False, indent=2, allow_nan=False) + "\n",
        encoding="utf-8",
    )
    checks = {
        "records_sha256": payload["inputs"]["records_sha256"],
        "records_used": len(records),
        "records_excluded_outside_students": excluded_outside,
        "audit": {
            **audit_checks,
            "summary": full["quality"],
        },
    }
    write_report(checks, cases)
    print(f"[write] {OUT_EXPECTED}")
    print(f"[write] {OUT_REPORT}")
    print(
        "[ok] 全周期复算与 C 审计一致："
        f"valid={full['quality']['valid_events']} pairs={full['quality']['student_question_pairs']} "
        f"first={full['summary']['overall_first_accuracy']:.6f} "
        f"latest={full['summary']['overall_latest_accuracy']:.6f}"
    )
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except VerifyError as error:
        print(f"[verify_c_web] 失败：{error}", file=sys.stderr)
        sys.exit(1)
