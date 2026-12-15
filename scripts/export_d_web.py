# -*- coding: utf-8 -*-
"""导出 D 模块知识地图静态结构数据（数据契约 v1）。

只读取 outputs/d_knowledge/audit/ 下已验证的 CSV：
    title_knowledge_map.csv       主知识点-题目关系（43）
    title_sub_knowledge_map.csv   子知识点-题目关系（44）
    knowledge_sub_knowledge_map.csv 主-子知识点父子关系（15）
    question_info.csv             唯一题目满分（38）

输出：
    frontend/public/data/d_knowledge.json

本脚本不读取原始日志、不重新执行清洗、不计算动态指标，也不导出学生和事件。
"""

from __future__ import annotations

import csv
import json
import math
import sys
from decimal import Decimal, InvalidOperation
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[1]
AUDIT_DIR = ROOT / "outputs" / "d_knowledge" / "audit"
OUT_PATH = ROOT / "frontend" / "public" / "data" / "d_knowledge.json"

SCHEMA_VERSION = "1.0"
TIMEZONE = "Asia/Shanghai"

EXPECTED = {
    "knowledge": 23,
    "main": 8,
    "sub": 15,
    "questions": 38,
    "main_relations": 43,
    "sub_relations": 44,
    "relations": 87,
    "parent_relations": 15,
}

SPECIAL_R8 = "r8S3g"
SPECIAL_Q7 = "Question_q7OpB2zCMmW9wS8uNt3H"
SPECIAL_Q7_SUBS = {"r8S3g_l0p5viby", "r8S3g_n0m9rsw4"}

TOP_LEVEL_FIELDS = {
    "schema_version",
    "is_fixture",
    "timezone",
    "students",
    "questions",
    "knowledge",
    "question_knowledge",
    "events",
}


class ExportError(RuntimeError):
    """数据导出或校验失败。"""


def fail(message: str) -> None:
    raise ExportError(message)


def read_csv(name: str, required_fields: list[str]) -> list[dict[str, str]]:
    """读取 UTF-8-SIG CSV，并检查字段存在、值非空。"""
    path = AUDIT_DIR / name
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

    print(f"[read] {name}: {len(rows)} 行，字段={fields}")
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


def build_knowledge(
    main_rows: list[dict[str, str]],
    sub_rows: list[dict[str, str]],
    parent_rows: list[dict[str, str]],
) -> list[dict[str, Any]]:
    """构建 8 个主知识点 + 15 个子知识点，并校验父子关系。"""
    main_ids = {row["knowledge"] for row in main_rows} | {
        row["knowledge"] for row in parent_rows
    }
    sub_ids = {row["sub_knowledge"] for row in sub_rows} | {
        row["sub_knowledge"] for row in parent_rows
    }

    if len(main_ids) != EXPECTED["main"]:
        fail(f"主知识点数量为 {len(main_ids)}，期望 {EXPECTED['main']}")
    if len(sub_ids) != EXPECTED["sub"]:
        fail(f"子知识点数量为 {len(sub_ids)}，期望 {EXPECTED['sub']}")
    if main_ids & sub_ids:
        fail(f"知识点编码同时出现在主/子集合：{sorted(main_ids & sub_ids)}")

    parent_map: dict[str, str] = {}
    for row in parent_rows:
        sub_id = row["sub_knowledge"]
        parent_id = row["knowledge"]
        previous = parent_map.get(sub_id)
        if previous is not None and previous != parent_id:
            fail(f"子知识点 {sub_id} 对应多个父节点：{previous}, {parent_id}")
        parent_map[sub_id] = parent_id

    if set(parent_map) != sub_ids:
        fail(
            "父子映射没有覆盖全部子知识点："
            f"缺少={sorted(sub_ids - set(parent_map))}，多出={sorted(set(parent_map) - sub_ids)}"
        )

    for sub_id, parent_id in parent_map.items():
        if parent_id not in main_ids:
            fail(f"子知识点 {sub_id} 的父节点 {parent_id} 不在主知识点集合中")

    knowledge: list[dict[str, Any]] = []
    # 主知识点在前，按 knowledge_id 稳定排序
    for main_id in sorted(main_ids):
        knowledge.append(
            {"knowledge_id": main_id, "level": "main", "parent_id": None}
        )
    # 子知识点按父节点分组、组内按编码稳定排序
    for sub_id in sorted(sub_ids, key=lambda item: (parent_map[item], item)):
        knowledge.append(
            {
                "knowledge_id": sub_id,
                "level": "sub",
                "parent_id": parent_map[sub_id],
            }
        )

    if len(knowledge) != EXPECTED["knowledge"]:
        fail(f"knowledge 数量为 {len(knowledge)}，期望 {EXPECTED['knowledge']}")
    if len({item["knowledge_id"] for item in knowledge}) != len(knowledge):
        fail("knowledge_id 存在重复")

    print(
        "[build] knowledge: "
        f"{len(knowledge)}（main={len(main_ids)}, sub={len(sub_ids)}）"
    )
    return knowledge


def build_questions(question_rows: list[dict[str, str]]) -> list[dict[str, Any]]:
    """构建 38 个唯一题目，满分来自 question_info.csv。"""
    scores: dict[str, int | float] = {}
    for row in question_rows:
        title_id = row["title_ID"]
        if title_id in scores:
            fail(f"question_info.csv 中题目重复：{title_id}")
        scores[title_id] = parse_full_score(title_id, row["full_score"])

    if len(scores) != EXPECTED["questions"]:
        fail(f"题目数量为 {len(scores)}，期望 {EXPECTED['questions']}")

    questions = [
        {"title_ID": title_id, "full_score": scores[title_id]}
        for title_id in sorted(scores)
    ]
    print(f"[build] questions: {len(questions)}")
    return questions


def build_relations(
    main_rows: list[dict[str, str]],
    sub_rows: list[dict[str, str]],
    knowledge: list[dict[str, Any]],
    questions: list[dict[str, Any]],
) -> list[dict[str, str]]:
    """合并 43 条主关系与 44 条子关系为 87 条 question_knowledge。"""
    knowledge_ids = {item["knowledge_id"] for item in knowledge}
    question_ids = {item["title_ID"] for item in questions}

    pair_to_level: dict[tuple[str, str], str] = {}
    relations: list[dict[str, str]] = []

    def add(title_id: str, knowledge_id: str, level: str) -> None:
        if title_id not in question_ids:
            fail(f"{level} 关系引用了不存在的题目：{title_id}")
        if knowledge_id not in knowledge_ids:
            fail(f"{level} 关系引用了不存在的知识点：{knowledge_id}")
        key = (title_id, knowledge_id)
        previous = pair_to_level.get(key)
        if previous is not None:
            fail(f"重复的题目-知识点关系：{key}（{previous}/{level}）")
        pair_to_level[key] = level
        relations.append({"title_ID": title_id, "knowledge_id": knowledge_id})

    for row in main_rows:
        add(row["title_ID"], row["knowledge"], "main")
    for row in sub_rows:
        add(row["title_ID"], row["sub_knowledge"], "sub")

    relations.sort(key=lambda item: (item["title_ID"], item["knowledge_id"]))

    if len(relations) != EXPECTED["relations"]:
        fail(f"question_knowledge 数量为 {len(relations)}，期望 {EXPECTED['relations']}")
    if len(pair_to_level) != len(relations):
        fail("question_knowledge 存在重复组合")

    print(
        "[build] question_knowledge: "
        f"{len(relations)}（main={len(main_rows)}, sub={len(sub_rows)}）"
    )
    return relations


def validate_payload(data: dict[str, Any]) -> None:
    """校验 JSON 顶层字段、数量、唯一性、外键、父子关系与特殊关系。"""
    if not isinstance(data, dict):
        fail("JSON 顶层必须是对象")
    if set(data) != TOP_LEVEL_FIELDS:
        fail(
            "JSON 顶层字段不符合契约："
            f"缺少={sorted(TOP_LEVEL_FIELDS - set(data))}，多出={sorted(set(data) - TOP_LEVEL_FIELDS)}"
        )
    if data["schema_version"] != SCHEMA_VERSION:
        fail(f"schema_version 必须为 {SCHEMA_VERSION}")
    if data["is_fixture"] is not False:
        fail("is_fixture 必须为 false")
    if data["timezone"] != TIMEZONE:
        fail(f"timezone 必须为 {TIMEZONE}")
    if data["students"] != []:
        fail("本阶段 students 必须为空数组")
    if data["events"] != []:
        fail("本阶段 events 必须为空数组")

    knowledge = data["knowledge"]
    questions = data["questions"]
    relations = data["question_knowledge"]

    if not isinstance(knowledge, list) or not isinstance(questions, list) or not isinstance(relations, list):
        fail("knowledge/questions/question_knowledge 必须是数组")

    if len(knowledge) != EXPECTED["knowledge"]:
        fail(f"knowledge 总数 {len(knowledge)} != {EXPECTED['knowledge']}")
    if len(questions) != EXPECTED["questions"]:
        fail(f"questions 总数 {len(questions)} != {EXPECTED['questions']}")
    if len(relations) != EXPECTED["relations"]:
        fail(f"question_knowledge 总数 {len(relations)} != {EXPECTED['relations']}")

    # 知识点结构
    level_by_id: dict[str, str] = {}
    for item in knowledge:
        if set(item) != {"knowledge_id", "level", "parent_id"}:
            fail(f"knowledge 对象字段不符合契约：{item}")
        knowledge_id = item["knowledge_id"]
        level = item["level"]
        parent_id = item["parent_id"]
        if not isinstance(knowledge_id, str) or not knowledge_id:
            fail("knowledge_id 必须为非空字符串")
        if knowledge_id in level_by_id:
            fail(f"knowledge_id 重复：{knowledge_id}")
        if level not in {"main", "sub"}:
            fail(f"非法 level：{knowledge_id} -> {level}")
        if level == "main":
            if parent_id is not None:
                fail(f"主知识点 parent_id 必须为 null：{knowledge_id}")
        else:
            if not isinstance(parent_id, str) or not parent_id:
                fail(f"子知识点 parent_id 必须为非空字符串：{knowledge_id}")
        level_by_id[knowledge_id] = level

    main_ids = {item["knowledge_id"] for item in knowledge if item["level"] == "main"}
    sub_items = [item for item in knowledge if item["level"] == "sub"]
    if len(main_ids) != EXPECTED["main"]:
        fail(f"main 知识点数量 {len(main_ids)} != {EXPECTED['main']}")
    if len(sub_items) != EXPECTED["sub"]:
        fail(f"sub 知识点数量 {len(sub_items)} != {EXPECTED['sub']}")
    if len({item["knowledge_id"] for item in sub_items}) != len(sub_items):
        fail("子知识点编码重复")

    parent_relations = 0
    for item in sub_items:
        parent_id = item["parent_id"]
        if parent_id not in level_by_id:
            fail(f"子知识点 {item['knowledge_id']} 的父节点不存在：{parent_id}")
        if level_by_id[parent_id] != "main":
            fail(f"子知识点 {item['knowledge_id']} 的父节点不是 main：{parent_id}")
        parent_relations += 1
    if parent_relations != EXPECTED["parent_relations"]:
        fail(f"主子知识点关系数量 {parent_relations} != {EXPECTED['parent_relations']}")

    # 知识点顺序：main 在前按编码排序，sub 按父节点、编码分组排序
    main_order = [item["knowledge_id"] for item in knowledge if item["level"] == "main"]
    if main_order != sorted(main_order):
        fail("knowledge 的 main 节点未按 knowledge_id 排序")
    sub_order = [item["knowledge_id"] for item in sub_items]
    expected_sub_order = [
        item["knowledge_id"]
        for item in sorted(sub_items, key=lambda item: (item["parent_id"], item["knowledge_id"]))
    ]
    if sub_order != expected_sub_order:
        fail("knowledge 的 sub 节点未按 parent_id、knowledge_id 分组排序")

    # 题目结构
    question_ids: set[str] = set()
    for item in questions:
        if set(item) != {"title_ID", "full_score"}:
            fail(f"questions 对象字段不符合契约：{item}")
        title_id = item["title_ID"]
        score = item["full_score"]
        if not isinstance(title_id, str) or not title_id:
            fail("title_ID 必须为非空字符串")
        if title_id in question_ids:
            fail(f"title_ID 重复：{title_id}")
        if isinstance(score, bool) or not isinstance(score, (int, float)):
            fail(f"{title_id} 的 full_score 不是数字：{score!r}")
        if not math.isfinite(float(score)) or score <= 0:
            fail(f"{title_id} 的 full_score 必须为有限正数：{score!r}")
        question_ids.add(title_id)
    if question_ids != {item["title_ID"] for item in questions}:
        fail("questions 的 title_ID 不唯一")

    if [item["title_ID"] for item in questions] != sorted(question_ids):
        fail("questions 未按 title_ID 排序")

    # 关系结构
    pair_seen: set[tuple[str, str]] = set()
    main_relations = 0
    sub_relations = 0
    relation_titles: set[str] = set()
    for item in relations:
        if set(item) != {"title_ID", "knowledge_id"}:
            fail(f"question_knowledge 对象字段不符合契约：{item}")
        title_id = item["title_ID"]
        knowledge_id = item["knowledge_id"]
        if title_id not in question_ids:
            fail(f"关系引用了不存在的题目：{title_id}")
        if knowledge_id not in level_by_id:
            fail(f"关系引用了不存在的知识点：{knowledge_id}")
        pair = (title_id, knowledge_id)
        if pair in pair_seen:
            fail(f"重复的题目-知识点关系：{pair}")
        pair_seen.add(pair)
        relation_titles.add(title_id)
        if level_by_id[knowledge_id] == "main":
            main_relations += 1
        else:
            sub_relations += 1

    if main_relations != EXPECTED["main_relations"]:
        fail(f"主知识点关系 {main_relations} != {EXPECTED['main_relations']}")
    if sub_relations != EXPECTED["sub_relations"]:
        fail(f"子知识点关系 {sub_relations} != {EXPECTED['sub_relations']}")

    if [item["title_ID"] for item in relations] != sorted(
        item["title_ID"] for item in relations
    ):
        fail("question_knowledge 未按 title_ID、knowledge_id 排序")
    ordered_pairs = [(item["title_ID"], item["knowledge_id"]) for item in relations]
    if ordered_pairs != sorted(ordered_pairs):
        fail("question_knowledge 未按 title_ID、knowledge_id 排序")

    # 特殊关系：r8S3g 5 道唯一题目
    r8_titles = {
        item["title_ID"] for item in relations if item["knowledge_id"] == SPECIAL_R8
    }
    if len(r8_titles) != 5:
        fail(f"{SPECIAL_R8} 应有 5 道唯一题目，实际 {len(r8_titles)}")

    # 特殊关系：q7Op 同一主知识点下两个子知识点
    q7_items = [item for item in relations if item["title_ID"] == SPECIAL_Q7]
    q7_main = {
        item["knowledge_id"]
        for item in q7_items
        if level_by_id[item["knowledge_id"]] == "main"
    }
    q7_subs = {
        item["knowledge_id"]
        for item in q7_items
        if level_by_id[item["knowledge_id"]] == "sub"
    }
    if q7_main != {SPECIAL_R8}:
        fail(f"{SPECIAL_Q7} 的主知识点应为 {SPECIAL_R8}，实际 {sorted(q7_main)}")
    if q7_subs != SPECIAL_Q7_SUBS:
        fail(f"{SPECIAL_Q7} 的子知识点应为 {sorted(SPECIAL_Q7_SUBS)}，实际 {sorted(q7_subs)}")

    print("[validate] 数量、唯一性、外键、父子关系、排序、特殊关系全部通过")
    print(
        "[validate] knowledge=23 (main=8, sub=15), questions=38, "
        "question_knowledge=87 (main=43, sub=44), parent_relations=15"
    )
    print(
        f"[validate] {SPECIAL_R8} 题目数=5；{SPECIAL_Q7} 主={SPECIAL_R8}，"
        f"子={sorted(SPECIAL_Q7_SUBS)}"
    )


def build_payload(
    main_rows: list[dict[str, str]],
    sub_rows: list[dict[str, str]],
    parent_rows: list[dict[str, str]],
    question_rows: list[dict[str, str]],
) -> dict[str, Any]:
    knowledge = build_knowledge(main_rows, sub_rows, parent_rows)
    questions = build_questions(question_rows)
    relations = build_relations(main_rows, sub_rows, knowledge, questions)
    payload = {
        "schema_version": SCHEMA_VERSION,
        "is_fixture": False,
        "timezone": TIMEZONE,
        "students": [],
        "questions": questions,
        "knowledge": knowledge,
        "question_knowledge": relations,
        "events": [],
    }
    validate_payload(payload)
    return payload


def write_payload(payload: dict[str, Any]) -> None:
    """先写临时文件并回读校验，通过后原子替换目标文件。"""
    OUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    text = json.dumps(
        payload,
        ensure_ascii=False,
        indent=2,
        allow_nan=False,
    ) + "\n"

    temp_path = OUT_PATH.with_name(OUT_PATH.name + ".tmp")
    try:
        temp_path.write_text(text, encoding="utf-8")
        loaded = json.loads(
            temp_path.read_text(encoding="utf-8"),
            parse_constant=lambda value: (_ for _ in ()).throw(
                ExportError(f"JSON 中出现非法数值：{value}")
            ),
        )
        validate_payload(loaded)
        temp_path.replace(OUT_PATH)
    finally:
        if temp_path.exists():
            temp_path.unlink()

    print(f"[write] {OUT_PATH}")
    print(f"[write] bytes={OUT_PATH.stat().st_size}")


def main() -> None:
    print(f"[input] {AUDIT_DIR}")
    print(f"[output] {OUT_PATH}")
    main_rows = read_csv("title_knowledge_map.csv", ["title_ID", "knowledge"])
    sub_rows = read_csv("title_sub_knowledge_map.csv", ["title_ID", "sub_knowledge"])
    parent_rows = read_csv(
        "knowledge_sub_knowledge_map.csv", ["knowledge", "sub_knowledge"]
    )
    question_rows = read_csv("question_info.csv", ["title_ID", "full_score"])

    payload = build_payload(main_rows, sub_rows, parent_rows, question_rows)
    write_payload(payload)


if __name__ == "__main__":
    try:
        main()
    except ExportError as exc:
        print(f"[FAIL] {exc}", file=sys.stderr)
        raise SystemExit(1)
    except Exception as exc:  # 保留完整堆栈，便于定位意外错误
        print(f"[FAIL] 未预期错误：{exc}", file=sys.stderr)
        raise
