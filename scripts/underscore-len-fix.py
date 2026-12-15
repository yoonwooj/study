#!/usr/bin/env python3
"""주관식 본문 빈칸(언더바) 길이를 정답 글자 수에 맞춘다.

- 기본은 드라이런: 어떤 행을 어떻게 바꿀지 목록만 만든다 (scripts/out/underscore-len-plan.json).
- --apply [--limit=N]: 행마다 현재 본문을 다시 읽어 변환한 뒤 PATCH 한다. 다른 작업이 같은 행을
  고쳤어도 덮어쓰지 않고, 이미 맞는 길이면 건드리지 않는다(다시 돌려도 안전).
- 되돌리기 기록: scripts/out/underscore-len-rollback.jsonl (행마다 바로 기록) →
  마지막에 scripts/out/underscore-len-rollback.json 으로 묶는다.
"""
import json
import os
import pathlib
import re
import sys
import time

import requests

URL = "https://bcrpgtvrvlqfadiqryif.supabase.co/rest/v1"
KEY = os.environ["SUPABASE_SERVICE_ROLE_KEY"]
H = {"apikey": KEY, "authorization": f"Bearer {KEY}", "content-type": "application/json"}
OUT = pathlib.Path("scripts/out")
OUT.mkdir(parents=True, exist_ok=True)
RUN = re.compile(r"_+")
MAX_TARGET = 12
apply = "--apply" in sys.argv
limit = 0
for arg in sys.argv:
    if arg.startswith("--limit="):
        limit = int(arg.split("=", 1)[1])

ROLLBACK_JSONL = OUT / "underscore-len-rollback.jsonl"


def patch_question(qid, text):
    r = requests.patch(
        f"{URL}/questions?id=eq.{qid}&select=id,question",
        headers={**H, "prefer": "return=representation"},
        data=json.dumps({"question": text}, ensure_ascii=False),
        timeout=60,
    )
    r.raise_for_status()
    rows = r.json()
    return rows[0]["question"] if rows else None


def get_question(qid):
    r = requests.get(f"{URL}/questions?id=eq.{qid}&select=id,question,answer", headers=H, timeout=60)
    r.raise_for_status()
    rows = r.json()
    return rows[0] if rows else None


def transform(text, target):
    """본문의 빈칸을 target 길이로 맞춘 본문을 돌려준다. 손대면 안 되거나 이미 맞으면 None."""
    runs = list(RUN.finditer(text))
    if not runs:
        return None
    if len(runs) > 1 and "공통" not in text:
        return None  # 빈칸이 여러 개면 서로 다른 답일 수 있어 건드리지 않는다.
    new = RUN.sub("_" * target, text)
    return new if new != text else None


scan = json.loads((OUT / "underscore-scan.json").read_text())
plan, skipped = [], []
for row in scan["rows"]:
    answer = (row["answer"] or "").strip()
    target = len(answer.replace(" ", ""))
    question = row["question"]
    if not target:
        skipped.append({**row, "why": "정답 없음"})
        continue
    if target > MAX_TARGET:
        skipped.append({**row, "why": f"정답이 너무 김({target}자 > {MAX_TARGET})"})
        continue
    if len(row["runs"]) > 1 and "공통" not in question:
        skipped.append({**row, "why": f"빈칸 {len(row['runs'])}개·공통 아님"})
        continue
    new = transform(question, target)
    if new is None:
        continue
    plan.append({"id": row["id"], "grade": row["grade"], "subject": row["subject"],
                 "answer": answer, "target": target, "before": question, "after": new})

print(f"변경 대상 {len(plan)}건 · 건너뜀 {len(skipped)}건 (적용: {apply})")
(OUT / "underscore-len-plan.json").write_text(json.dumps(
    {"created_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), "plan": plan, "skipped": skipped},
    ensure_ascii=False, indent=1))

if not apply:
    for item in plan[:5]:
        print(f"[{item['id']}] target={item['target']} {item['answer']}")
        print("  전:", item["before"][:110].replace("\n", " / "))
        print("  후:", item["after"][:110].replace("\n", " / "))
    sys.exit(0)

already = {}
if ROLLBACK_JSONL.exists():
    for line in ROLLBACK_JSONL.read_text().splitlines():
        if line.strip():
            item = json.loads(line)
            already[item["id"]] = item

ok, untouched, failed, done_ids = 0, 0, [], set()
todo = [item for item in plan if item["id"] not in already]
if limit:
    todo = todo[:limit]
print(f"이번 실행 대상 {len(todo)}건 (이미 기록 {len(already)}건)")
with ROLLBACK_JSONL.open("a") as log:
    for item in todo:
        try:
            # 같은 행을 다른 작업이 먼저 고쳤을 수 있으므로 지금 본문을 다시 읽어 변환한다.
            current = get_question(item["id"])
            if not current:
                failed.append({"id": item["id"], "why": "행 없음"})
                continue
            text = current["question"] or ""
            target = len((current.get("answer") or "").strip().replace(" ", ""))
            if not target or target > MAX_TARGET:
                failed.append({"id": item["id"], "why": "정답 길이 재계산 실패"})
                continue
            new = transform(text, target)
            if new is None:
                # 이미 다른 실행/작업이 맞춰 둔 행: 최초 스냅샷 본문을 되돌리기 기록으로 남긴다.
                untouched += 1
                entry = {"id": item["id"], "answer": current.get("answer"),
                         "before": item["before"], "after": text, "note": "이전 실행에서 반영됨(스냅샷 본문)"}
                log.write(json.dumps(entry, ensure_ascii=False) + "\n")
                log.flush()
                already[item["id"]] = entry
                continue
            returned = patch_question(item["id"], new)
            if returned != new:
                failed.append({"id": item["id"], "why": f"저장 결과 불일치: {str(returned)[:60]}"})
                continue
            entry = {"id": item["id"], "answer": current.get("answer"), "before": text, "after": new}
            log.write(json.dumps(entry, ensure_ascii=False) + "\n")
            log.flush()
            already[item["id"]] = entry
            ok += 1
        except Exception as e:  # noqa: BLE001
            failed.append({"id": item["id"], "why": str(e)[:200]})

rows = list(already.values())
(OUT / "underscore-len-rollback.json").write_text(json.dumps(
    {"created_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), "rows": rows},
    ensure_ascii=False, indent=1))
print(f"적용 완료 {ok}건 · 이전 반영 {untouched}건 · 실패 {len(failed)}건 · 누적 기록 {len(rows)}건 · 남음 {len(plan) - len(already)}건")
for f in failed[:10]:
    print("  실패", f)
