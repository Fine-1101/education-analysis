"""B 维护的统一网页数据生成入口（PLAN2 §4.7、§8）。

用法：
    python scripts/build_web_data.py              # 生成 B 事件包，并汇总已有成员的网页数据
    python scripts/build_web_data.py --with-exports   # 先运行 A/C/D 的导出脚本（存在时），再生成 B
    python scripts/build_web_data.py --only-b     # 只生成 B 事件包，不写 data_manifest.json

步骤：
1. （可选）调用 scripts/export_a_web.py、export_c_web.py、export_d_web.py（文件存在且退出码为 0 才继续）。
2. 调用 scripts/export_b_web.py 生成 events.json / events_meta.json / events_daily.json；
   A 的去重记录 outputs/a_students/records_deduplicated.csv 必须存在，否则报错退出。
3. 检查 frontend/public/data 中的各成员数据文件，写入 data_manifest.json（版本、生成时间、数量、文件大小）。
4. 示例数据 data/fixtures/workbench_v1.json 属于测试包，不得混入 frontend/public/data。
"""
from __future__ import annotations

import argparse
import hashlib
import json
import subprocess
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SCRIPTS = ROOT / "scripts"
PUBLIC_DATA = ROOT / "frontend/public/data"
RECORDS_FILE = ROOT / "outputs/a_students/records_deduplicated.csv"

MEMBER_EXPORTS = [
    ("A", "export_a_web.py"),
    ("C", "export_c_web.py"),
    ("D", "export_d_web.py"),
]
MEMBER_FILES = {
    "A": ["a_students.json"],
    "B": ["events.json", "events_meta.json", "events_daily.json"],
    "C": ["c_questions.json", "question_knowledge.json"],
    "D": ["d_knowledge.json"],
}
FIXTURE_NAME = "workbench_v1.json"


def sha256_of_prefix(path: Path, limit: int = 1 << 20) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        h.update(f.read(limit))
    return h.hexdigest()


def run_export(script: Path) -> tuple[bool, str]:
    if not script.exists():
        return False, f"脚本不存在：{script.name}（跳过，由对应成员另行提供）"
    started = time.perf_counter()
    proc = subprocess.run(
        [sys.executable, "-X", "utf8", str(script)],
        cwd=str(ROOT), capture_output=True, text=True, encoding="utf-8", errors="replace",
    )
    elapsed = time.perf_counter() - started
    if proc.returncode != 0:
        tail = (proc.stderr or proc.stdout or "").strip().splitlines()[-3:]
        return False, f"{script.name} 失败（退出码 {proc.returncode}，{elapsed:.1f}s）：" + " | ".join(tail)
    return True, f"{script.name} 完成（{elapsed:.1f}s）"


def count_records(path: Path) -> int | None:
    try:
        with path.open("r", encoding="utf-8") as f:
            data = json.load(f)
    except (OSError, json.JSONDecodeError):
        return None
    if isinstance(data, dict):
        for key in ("events", "students", "questions", "knowledge"):
            if isinstance(data.get(key), list):
                return len(data[key])
        return None
    return len(data) if isinstance(data, list) else None


def build_manifest(only_b: bool, export_log: list[dict]) -> dict:
    files = {}
    for member, names in MEMBER_FILES.items():
        for name in names:
            p = PUBLIC_DATA / name
            if p.exists():
                files[name] = {
                    "member": member,
                    "bytes": p.stat().st_size,
                    "records": count_records(p) if name.endswith(".json") else None,
                    "sha256_head": sha256_of_prefix(p),
                }
            else:
                files[name] = {"member": member, "missing": True}
    fixture_in_public = (PUBLIC_DATA / FIXTURE_NAME).exists()
    meta = {}
    meta_path = PUBLIC_DATA / "events_meta.json"
    if meta_path.exists():
        try:
            meta = json.loads(meta_path.read_text(encoding="utf-8"))
        except json.JSONDecodeError:
            meta = {}
    return {
        "schema_version": "1.0",
        "is_fixture": False,
        "generated_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "generator": "scripts/build_web_data.py",
        "timezone": "Asia/Shanghai",
        "source_records": meta.get("source_records"),
        "b_event_summary": meta.get("counts"),
        "b_event_range": meta.get("range"),
        "files": files,
        "exports": export_log,
        "checks": {
            "a_records_exists": RECORDS_FILE.exists(),
            "fixture_in_public_data": fixture_in_public,
            "fixture_note": "测试样例只允许位于 data/fixtures/，不得混入正式输出。",
        },
    }


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(description="统一网页数据生成入口（B维护）")
    p.add_argument("--with-exports", action="store_true", help="先运行 A/C/D 的导出脚本（存在时）")
    p.add_argument("--only-b", action="store_true", help="只生成 B 事件包")
    args = p.parse_args(argv)

    if not RECORDS_FILE.exists():
        print("缺少 A 的去重记录：", RECORDS_FILE)
        print("请先运行：python scripts/a_students.py")
        return 2

    export_log: list[dict] = []
    if args.with_exports and not args.only_b:
        for member, script_name in MEMBER_EXPORTS:
            ok, message = run_export(SCRIPTS / script_name)
            export_log.append({"member": member, "script": script_name, "ok": ok, "message": message})
            print(("[ok] " if ok else "[skip] ") + message)

    ok, message = run_export(SCRIPTS / "export_b_web.py")
    export_log.append({"member": "B", "script": "export_b_web.py", "ok": ok, "message": message})
    print(("[ok] " if ok else "[fail] ") + message)
    if not ok:
        return 1

    if not args.only_b:
        manifest = build_manifest(args.only_b, export_log)
        dest = PUBLIC_DATA / "data_manifest.json"
        dest.write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")
        print("已写入：", dest)
    print("网页数据目录：", PUBLIC_DATA)
    return 0


if __name__ == "__main__":
    sys.exit(main())
