"""导出B模块网页事件包（PLAN2 §4、§8、§13.1）。

输入：A 修复班级、九字段去重后的日志 outputs/a_students/records_deduplicated.csv
      + 原始学生表 data/raw/chinavis2024_education/Data_StudentInfo.csv
输出：frontend/public/data/events.json        网页事件事件数组（或包对象，见 --package）
      frontend/public/data/events_meta.json   统计与审计（来源、状态、范围、检查）
      frontend/public/data/events_daily.json  按北京时间自然日的日索引与日期边界

口径：
- 每行一次保留的提交；排除无法匹配学生表的记录（单独保存在 A 的 unmatched_students.csv）。
- 事件按 (time, event_id) 升序保存；event_id = 来源文件名 + ":" + 原CSV数据行序号（1 起，即 index+1）。
- state 原样保留未知状态并标记 is_unknown_state；B 不做 C 的合法状态筛选。
- time 为 Unix 整数秒；显示按 Asia/Shanghai。
"""
from __future__ import annotations

import argparse
import csv
import hashlib
import json
import sys
import time
from collections import Counter, defaultdict
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
STUDENT_FILE = ROOT / "data/raw/chinavis2024_education/Data_StudentInfo.csv"
TITLE_FILE = ROOT / "data/raw/chinavis2024_education/Data_TitleInfo.csv"
RECORDS_FILE = ROOT / "outputs/a_students/records_deduplicated.csv"
UNMATCHED_FILE = ROOT / "outputs/a_students/unmatched_students.csv"
A_METRICS_FILE = ROOT / "outputs/a_students/audit/score_analysis_metrics.json"
OUT_DIR = ROOT / "frontend/public/data"

KNOWN_STATES = {"Absolutely_Correct", "Absolutely_Error", "Partially_Correct"} | {
    f"Error{i}" for i in range(1, 10)
}
TZ_OFFSET = 8 * 3600  # Asia/Shanghai, 无夏令时


def sha256_of(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def day_of(time_sec: int) -> str:
    """北京时间自然日（UTC+8，固定偏移）。"""
    return datetime.fromtimestamp(time_sec + TZ_OFFSET, tz=timezone.utc).strftime("%Y-%m-%d")


def day_start(time_sec: int) -> int:
    return (time_sec + TZ_OFFSET) // 86400 * 86400 - TZ_OFFSET


def day_end(time_sec: int) -> int:
    return day_start(time_sec) + 86399


def read_students() -> set[str]:
    with STUDENT_FILE.open(encoding="utf-8-sig", newline="") as f:
        return {row["student_ID"].strip() for row in csv.DictReader(f) if row["student_ID"].strip()}


def read_titles() -> set[str]:
    with TITLE_FILE.open(encoding="utf-8-sig", newline="") as f:
        return {row["title_ID"].strip() for row in csv.DictReader(f) if row["title_ID"].strip()}


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    p = argparse.ArgumentParser(description="导出B网页事件包")
    p.add_argument("--events", choices=["array", "package"], default="array",
                   help="events.json 形态：array=只含事件数组；package=含元信息的包对象")
    p.add_argument("--records", default=str(RECORDS_FILE), help="A去重记录CSV")
    p.add_argument("--out", default=str(OUT_DIR), help="输出目录")
    return p.parse_args(argv)


def export(records_path: Path, out_dir: Path, events_form: str = "array") -> dict:
    out_dir.mkdir(parents=True, exist_ok=True)
    started = time.perf_counter()
    student_ids = read_students()
    title_ids = read_titles()

    events: list[dict] = []
    stats = {
        "input_rows": 0,
        "excluded_unmatched_student": 0,
        "excluded_invalid": 0,
        "unknown_state": 0,
        "excluded_duplicates": 0,
    }
    excluded_unmatched: list[dict] = []
    unknown_rows: list[dict] = []
    seen_ids: set[str] = set()
    bad_time = 0
    bad_student = 0
    bad_title = 0

    with records_path.open(encoding="utf-8-sig", newline="") as f:
        reader = csv.DictReader(f)
        for row in reader:
            stats["input_rows"] += 1
            index_str = (row.get("index") or "").strip()
            source_file = (row.get("source_file") or "").strip()
            student_id = (row.get("student_ID") or "").strip()
            title_id = (row.get("title_ID") or "").strip()
            class_name = (row.get("class") or "").strip()
            state = (row.get("state") or "").strip() or None
            time_str = (row.get("time") or "").strip()
            score_str = (row.get("score") or "").strip()

            try:
                row_no = int(index_str) + 1
            except ValueError:
                row_no = None
            event_id = f"{source_file}:{row_no}" if row_no is not None else f"{source_file}:bad-{stats['input_rows']}"

            if student_id not in student_ids:
                stats["excluded_unmatched_student"] += 1
                excluded_unmatched.append({
                    "event_id": event_id, "source_file": source_file,
                    "source_row": row_no, "index": index_str,
                    "student_ID": student_id, "class_name": class_name,
                    "title_ID": title_id, "reason": "student_ID not in Data_StudentInfo.csv",
                })
                continue

            try:
                t = float(time_str)
                if not t.is_integer():
                    raise ValueError("non-integer seconds")
                time_value = int(t)
            except ValueError:
                stats["excluded_invalid"] += 1
                bad_time += 1
                continue
            try:
                score_value = None if score_str == "" else int(float(score_str))
            except ValueError:
                stats["excluded_invalid"] += 1
                continue
            if title_id not in title_ids:
                bad_title += 1
            if row_no is None or event_id in seen_ids:
                stats["excluded_duplicates"] += 1
                continue
            seen_ids.add(event_id)
            # 空值/缺失状态同样属于未知状态，明确标记（PLAN2 §4 数据规则）。
            is_unknown = state is None or state not in KNOWN_STATES
            if is_unknown:
                stats["unknown_state"] += 1
                unknown_rows.append({
                    "event_id": event_id, "student_ID": student_id, "title_ID": title_id,
                    "time": time_value, "time_bj": day_of(time_value) + " " +
                    datetime.fromtimestamp(time_value + TZ_OFFSET, tz=timezone.utc).strftime("%H:%M:%S"),
                    "state": state, "source_file": source_file, "source_row": row_no,
                })
            event = {
                "event_id": event_id,
                "student_ID": student_id,
                "title_ID": title_id,
                "class_name": class_name,
                "time": time_value,
                "state": state,
                "score": score_value,
                "source_file": source_file,
                "source_row": row_no,
            }
            if is_unknown:
                event["is_unknown_state"] = True
            events.append(event)

    # 排序：time 升序；同秒按 event_id 字符串稳定排列（与前端 eventIndex.js 及测试口径一致）。
    events.sort(key=lambda e: (e["time"], e["event_id"]))
    for i, e in enumerate(events):
        e["seq"] = i

    # ---- 日索引（北京时间自然日） ----
    day_counts: Counter[str] = Counter()
    day_first_last: dict[str, list[int]] = {}
    state_counts: Counter[str] = Counter()
    class_counts: Counter[str] = Counter()
    student_set: set[str] = set()
    title_set: set[str] = set()
    by_student: dict[str, int] = defaultdict(int)
    for e in events:
        d = day_of(e["time"])
        day_counts[d] += 1
        fl = day_first_last.setdefault(d, [e["time"], e["time"]])
        fl[0] = min(fl[0], e["time"])
        fl[1] = max(fl[1], e["time"])
        state_counts["未知状态" if e.get("is_unknown_state") else (e["state"] or "null")] += 1
        class_counts[e["class_name"]] += 1
        student_set.add(e["student_ID"])
        title_set.add(e["title_ID"])
        by_student[e["student_ID"]] += 1

    min_time = events[0]["time"] if events else None
    max_time = events[-1]["time"] if events else None
    first_day = day_of(min_time) if min_time is not None else None
    last_day = day_of(max_time) if max_time is not None else None
    if first_day and last_day:
        d0 = datetime.strptime(first_day, "%Y-%m-%d").date()
        d1 = datetime.strptime(last_day, "%Y-%m-%d").date()
        span_days = (d1 - d0).days + 1
    else:
        span_days = 0

    days = []
    for d in sorted(day_counts):
        start = datetime.strptime(d, "%Y-%m-%d").replace(tzinfo=timezone.utc).timestamp() - TZ_OFFSET
        days.append({
            "date": d,
            "start_time": int(start),
            "end_time": int(start) + 86399,
            "event_count": day_counts[d],
            "first_event_time": day_first_last[d][0],
            "last_event_time": day_first_last[d][1],
        })

    daily_index = {
        "schema_version": "1.0",
        "timezone": "Asia/Shanghai",
        "day_count": len(days),
        "span_days": span_days,
        "days_without_events": span_days - len(days),
        "first_date": first_day,
        "last_date": last_day,
        "min_event_time": min_time,
        "max_event_time": max_time,
        "min_date_start_time": int(datetime.strptime(first_day, "%Y-%m-%d").replace(tzinfo=timezone.utc).timestamp()) - TZ_OFFSET if first_day else None,
        "days": days,
    }

    # ---- 与 A 的审计对账 ----
    a_metrics = {}
    if A_METRICS_FILE.exists():
        try:
            a_metrics = json.loads(A_METRICS_FILE.read_text(encoding="utf-8"))
        except json.JSONDecodeError:
            a_metrics = {}
    audit_checks = {
        "matched_student_records": len(events),
        "excluded_unmatched_student": stats["excluded_unmatched_student"],
        "matched_equals_a_metrics": (a_metrics.get("matched_records") == len(events)) if a_metrics else None,
        "unique_students": len(student_set),
        "unique_titles": len(title_set),
        "student_question_pairs": len({(e["student_ID"], e["title_ID"]) for e in events}),
        "unknown_state_records": stats["unknown_state"],
        "bad_integer_time": bad_time,
        "title_not_in_titleinfo": bad_title,
        "record_excluded_invalid_row": stats["excluded_invalid"] - bad_time,
        "excluded_duplicate_event_id": stats["excluded_duplicates"],
    }

    meta = {
        "schema_version": "1.0",
        "is_fixture": False,
        "generated_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "timezone": "Asia/Shanghai",
        "generator": "scripts/export_b_web.py",
        "source_records": {
            "path": str(records_path.relative_to(ROOT)).replace("\\", "/") if records_path.resolve().is_relative_to(ROOT.resolve()) else str(records_path),
            "sha256": sha256_of(records_path),
            "rows": stats["input_rows"],
            "student_info_rows": len(student_ids),
        },
        "range": {
            "min_time": min_time,
            "max_time": max_time,
            "first_date": first_day,
            "last_date": last_day,
            "span_days": span_days,
        },
        "counts": audit_checks,
        "stats": stats,
        "state_counts": dict(sorted(state_counts.items(), key=lambda kv: (-kv[1], kv[0]))),
        "class_counts": dict(sorted(class_counts.items(), key=lambda kv: int(kv[0].replace("Class", "")) if kv[0].replace("Class", "").isdigit() else 0)),
        "json_keys": {
            "events": ["event_id", "student_ID", "title_ID", "class_name", "time",
                       "state", "score", "source_file", "source_row", "seq", "is_unknown_state?"],
            "note": "event_id 为来源文件名+数据行序号（1起），仅用于网页追溯，不是原系统唯一提交ID。",
        },
        "unknown_state_marker": "is_unknown_state=true 表示 state 不属于官方12种状态；B保留该行为事件，C按有效状态另行筛选。",
    }

    events_json = events if events_form == "array" else {"schema_version": "1.0", "is_fixture": False,
                                                          "timezone": "Asia/Shanghai",
                                                          "stats": audit_checks, "events": events}
    (out_dir / "events.json").write_text(json.dumps(events_json, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    (out_dir / "events_meta.json").write_text(json.dumps(meta, ensure_ascii=False, indent=2), encoding="utf-8")
    (out_dir / "events_daily.json").write_text(json.dumps(daily_index, ensure_ascii=False, indent=1), encoding="utf-8")

    # 审计文件（放在 B 输出目录，便于报告引用）
    audit_dir = ROOT / "outputs/b_behaviors/audit"
    audit_dir.mkdir(parents=True, exist_ok=True)
    def write_csv(path: Path, rows: list[dict], fields: list[str]) -> None:
        with path.open("w", encoding="utf-8-sig", newline="") as f:
            w = csv.DictWriter(f, fieldnames=fields, extrasaction="ignore")
            w.writeheader()
            w.writerows(rows)
    write_csv(audit_dir / "web_excluded_unmatched.csv", excluded_unmatched,
              ["event_id", "source_file", "source_row", "index", "student_ID", "class_name", "title_ID", "reason"])
    write_csv(audit_dir / "web_unknown_state_records.csv", unknown_rows,
              ["event_id", "student_ID", "title_ID", "time", "time_bj", "state", "source_file", "source_row"])

    elapsed = time.perf_counter() - started
    return {"meta": meta, "days": daily_index, "elapsed": elapsed}


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)
    result = export(Path(args.records), Path(args.out), args.events)
    m = result["meta"]
    print("B事件包导出完成：", Path(args.out))
    print("事件数：", m["counts"]["matched_student_records"],
          "| 排除未匹配学生：", m["counts"]["excluded_unmatched_student"],
          "| 未知状态：", m["counts"]["unknown_state_records"])
    print("时间范围：", m["range"]["first_date"], "~", m["range"]["last_date"],
          "（", m["range"]["span_days"], "个自然日，无事件日期", result["days"]["days_without_events"], "天）")
    print("耗时：%.2fs" % result["elapsed"])
    return 0


if __name__ == "__main__":
    sys.exit(main())
