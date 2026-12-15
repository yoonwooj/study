#!/usr/bin/env python3
"""주관식 활성 문항의 본문 빈칸(언더바) 길이를 정답 글자 수와 비교한다 (읽기 전용).

결과: scripts/out/underscore-scan.json
"""
import json
import os
import pathlib
import re
import time

import requests

URL = "https://bcrpgtvrvlqfadiqryif.supabase.co/rest/v1"
KEY = os.environ["SUPABASE_SERVICE_ROLE_KEY"]
H = {"apikey": KEY, "authorization": f"Bearer {KEY}"}
OUT = pathlib.Path("scripts/out")
OUT.mkdir(parents=True, exist_ok=True)
TEST_PUB = {"TEST-SEED", "테스트용(임시)"}


def rest_all(path):
    rows, offset = [], 0
    while True:
        r = requests.get(
            f"{URL}/{path}{'&' if '?' in path else '?'}limit=1000&offset={offset}",
            headers=H, timeout=60,
        )
        r.raise_for_status()
        page = r.json()
        rows.extend(page)
        if len(page) < 1000:
            return rows
        offset += 1000
        time.sleep(0.15)


units = rest_all("textbook_units?select=id,grade,semester,subject,publisher,unit_name&order=id")
runs = rest_all("generation_runs?select=id,status&order=id")
questions = rest_all(
    "questions?select=id,unit_id,question,question_type,answer,acceptable_answers,generation_run_id&order=id"
)

COMPLETED = {r["id"] for r in runs if r["status"] == "completed"}
unit_by_id = {int(u["id"]): u for u in units}
scope = []
for q in questions:
    if q.get("question_type") != "주관식":
        continue
    if q.get("generation_run_id") is not None and q["generation_run_id"] not in COMPLETED:
        continue
    u = unit_by_id.get(int(q["unit_id"])) or {}
    if u.get("publisher") in TEST_PUB:
        continue
    scope.append({**q, "grade": u.get("grade"), "subject": u.get("subject"), "unit_name": u.get("unit_name")})

RUN = re.compile(r"_+")
rows = []
for q in scope:
    text = q.get("question") or ""
    runs_ = [(m.start(), m.end(), m.group(0)) for m in RUN.finditer(text)]
    if not runs_:
        continue
    answer = (q.get("answer") or "").strip()
    target = len(answer.replace(" ", ""))
    rows.append({
        "id": q["id"], "grade": q["grade"], "subject": q["subject"], "unit_name": q["unit_name"],
        "question": text, "answer": answer, "target_len": target,
        "runs": [{"start": s, "end": e, "len": len(t)} for s, e, t in runs_],
        "run": q.get("generation_run_id"),
    })

payload = {
    "fetched_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
    "scope_short_answer": len(scope),
    "with_underscore": len(rows),
    "rows": rows,
}
(OUT / "underscore-scan.json").write_text(json.dumps(payload, ensure_ascii=False, indent=1))

multi = [r for r in rows if len(r["runs"]) > 1]
single = [r for r in rows if len(r["runs"]) == 1]
print("주관식 활성:", len(scope), "언더바 포함:", len(rows), "단일 빈칸:", len(single), "여러 빈칸:", len(multi))
from collections import Counter
print("길이 불일치(단일):", sum(1 for r in single if r["runs"][0]["len"] != r["target_len"]))
print("일치(단일):", sum(1 for r in single if r["runs"][0]["len"] == r["target_len"]))
print("target_len 분포:", Counter(r["target_len"] for r in single).most_common(12))
print("run len 분포:", Counter(r["runs"][0]["len"] for r in single).most_common(12))
