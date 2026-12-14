#!/usr/bin/env python3
"""EBS 초등 만점왕(2022 개정) 강좌에서 단원별 개념 강의를 찾아 매핑 JSON을 만든다.

사용:
    python3 scripts/ebs-lecture-links.py               # 강좌 페이지를 새로 받아 갱신
    python3 scripts/ebs-lecture-links.py --cache DIR   # 받아 둔 HTML 재사용(DIR/c<courseId>.html)

결과:
    scripts/out/ebs-lecture-links.json     단원별 매핑 + 집계
    scripts/out/ebs-lecture-courses.json   강좌별 강의 목록(검수용)
    public/data/ebs-lecture-links.json     앱이 쓰는 축약본(key = 학년-학기-과목-단원명)

대상 단원 목록은 대량 생성 계획 파일(scripts/out/bulk-plan-*.json)의 representatives(대표 단원)를 쓴다.
없으면 Supabase textbook_units에서 직접 묶어도 되지만, 지금은 계획 파일이 기준이다.
"""
import argparse
import datetime
import glob
import json
import os
import re
import sys
import urllib.request
from collections import Counter, defaultdict

UA = {"User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/120 Safari/537.36"}
SERIES_URL = "https://primary.ebs.co.kr/course/series/list?seriesId=S00053"
COURSE_URL = "https://primary.ebs.co.kr/course/view?courseId={cid}"
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def fetch(url, cache_dir, name):
    path = os.path.join(cache_dir, name) if cache_dir else None
    if path and os.path.exists(path):
        return open(path, encoding="utf-8", errors="ignore").read()
    req = urllib.request.Request(url, headers=UA)
    with urllib.request.urlopen(req, timeout=90) as res:
        body = res.read().decode("utf-8", "ignore")
    if path:
        open(path, "w", encoding="utf-8").write(body)
    return body


def harvest_courses(cache_dir):
    """만점왕 2022 개정 강좌 목록(series S00053)에서 courseId와 강좌명을 뽑는다."""
    html = fetch(SERIES_URL, cache_dir, "series-S00053.html")
    courses = {}
    for m in re.finditer(r'course/view\?courseId=(\d+)[^>]*>\s*<strong>([^<]+)</strong>', html):
        cid, title = m.group(1), m.group(2).strip()
        if re.search(r"만점왕 (국어|수학|사회|과학) [1-6]-[12]$", title):
            courses[cid] = {"course_id": cid, "title": title}
    return courses


def parse_lectures(html):
    lectures = []
    for m in re.finditer(r'<option value=""\s*(.*?)>(.*?)</option>', html, re.S):
        attrs, text = m.group(1), m.group(2)
        lid = re.search(r'data-lectId="([^"]+)"', attrs)
        title = re.sub(r"\s+", " ", text.replace("&nbsp;", " ")).strip()
        if lid and title:
            lectures.append({"lectId": lid.group(1), "title": title})
    return lectures


def teacher_of(html):
    m = re.search(r"선생님 : ([가-힣]{2,5}) 선생님", html)
    return m.group(1) if m else None


def _book(s):
    s = s.replace("\u00a0", " ")
    s = re.sub(r"\(BOOK\s*\d[^)]*\)", "", s, flags=re.I)
    s = s.replace("수행 평가 미리보기", "").replace("문해력 쑥쑥", "").replace("학교 시험 만점왕", "")
    s = re.sub(r"[①②③④⑤⑥⑦⑧⑨⑩]", "", s)
    s = re.sub(r"_?\s*BOOK\s*\d", "", s, flags=re.I)
    s = re.sub(r",\s*\d+\s*$", "", s)  # '_BOOK1, 2' 꼬리
    return s


def strip_tail(s):
    s = _book(s)
    s = re.sub(r"[-–—]\s*(?:대)?단원\s*마무리.*$", "", s)
    s = re.sub(r"\s*[-–—]\s*$", "", s.strip())
    prev = None
    while prev != s:
        prev = s
        s = re.sub(r"\(\s*\d+\s*\)\s*$", "", s.strip())
        s = re.sub(r"\s*[-–—]\s*$", "", s.strip())
    return re.sub(r"[\s\.,·・'\"“”‘’~\-–—_/|:;!?]", "", s)


def clean_lecture(t):
    t = t.strip()
    t = re.sub(r"^\s*\[?\d+강\]?\)?\s*", "", t)
    t = re.sub(r"^\s*\d+단원\s*마무리\s*[_:]?\s*", "", t)
    t = re.sub(r"^\s*\d{1,2}\s*[\.\)]\s*", "", t)
    t = re.sub(r"^(?:실전!|실전)\s*", "", t)
    return strip_tail(t)


def clean_unit(u):
    u = re.sub(r"^\s*\d+단원\s*마무리\s*[_:]?\s*", "", u.strip())
    u = _book(u)
    u = re.sub(r"\(\s*(\d+)\s*\)\s*$", r"\1", u.strip())  # '덧셈과 뺄셈(2)' → '덧셈과뺄셈2'
    return re.sub(r"[\s\.,·・'\"“”‘’~\-–—_/|:;!?]", "", u)


def bigrams(s):
    return {s[i:i + 2] for i in range(len(s) - 1)} or ({s} if s else set())


def sim(a, b):
    A, B = bigrams(a), bigrams(b)
    return len(A & B) / max(1, len(A | B))


def build_segments(lectures):
    """'N단원 마무리' 강의를 경계로 대단원 구획을 나눈다."""
    idx = [i for i, l in enumerate(lectures) if "오리엔테이션" not in l["title"]]
    start = idx[0] if idx else 0
    blocks, cur = [], None
    for i in range(start, len(lectures)):
        if "마무리" in lectures[i]["title"]:
            cur = [i, i] if cur is None else [cur[0], i]
        elif cur is not None:
            blocks.append(tuple(cur))
            cur = None
    if cur is not None:
        blocks.append(tuple(cur))
    segs, prev = [], start - 1
    for b in blocks:
        segs.append((prev + 1, b[1]))
        prev = b[1]
    if prev < len(lectures) - 1:
        segs.append((prev + 1, len(lectures) - 1))
    if not segs:
        segs = [(start, len(lectures) - 1)]
    return segs


def seg_of(segs, i):
    for k, (a, b) in enumerate(segs):
        if a <= i <= b:
            return k, a, b
    return None


def seg_start(lectures, a, b):
    for i in range(a, b + 1):
        t = lectures[i]["title"]
        if "마무리" not in t and "오리엔테이션" not in t:
            return i
    return a


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--cache", default="")
    ap.add_argument("--plan", default="")
    args = ap.parse_args()
    cache = args.cache or None
    if cache:
        os.makedirs(cache, exist_ok=True)

    plan_path = args.plan
    if not plan_path:
        plans = sorted(glob.glob(os.path.join(ROOT, "scripts/out/bulk-plan-*.json")))
        if not plans:
            sys.exit("대량 생성 계획 파일(scripts/out/bulk-plan-*.json)이 없습니다.")
        plan_path = plans[-1]
    reps = json.load(open(plan_path, encoding="utf-8"))["representatives"]

    courses = harvest_courses(cache)
    detail = {}
    for cid, c in courses.items():
        html = fetch(COURSE_URL.format(cid=cid), cache, f"c{cid}.html")
        c["teacher"] = teacher_of(html)
        c["lectures"] = parse_lectures(html)
        c["segments"] = build_segments(c["lectures"])
        detail[cid] = c

    coursemap = {}
    for cid, c in detail.items():
        m = re.search(r"만점왕 (국어|수학|사회|과학) ([1-6])-([12])$", c["title"])
        if m:
            coursemap[(int(m.group(2)), int(m.group(3)), m.group(1))] = cid

    groups = defaultdict(list)
    for r in reps:
        groups[(r["grade"], r["semester"], r["subject"])].append(r)

    units = []
    for key, group in groups.items():
        cid = coursemap.get(key)
        uniq = sorted({u["unit_number"] for u in group})
        for r in group:
            rec = {
                "grade": r["grade"], "semester": r["semester"], "subject": r["subject"],
                "unit_number": r["unit_number"], "unit_name": r["unit_name"], "rep_unit_id": r["unit_id"],
                "publisher": r["publisher"], "unit_rows": len(r.get("members") or []),
                "target_unit_ids": [m["id"] for m in (r.get("members") or [])],
                "topics": r["topics"], "match": None,
            }
            if not cid:
                rec["reason"] = "EBS 만점왕 통합 교과 강좌 없음" if r["subject"] == "통합" else "EBS 만점왕 강좌 없음"
                units.append(rec)
                continue
            c = detail[cid]
            lects, segs = c["lectures"], c["segments"]
            target, hit, method = clean_unit(r["unit_name"]), None, None
            for i, l in enumerate(lects):
                t = clean_lecture(l["title"])
                if not t or "오리엔테이션" in l["title"]:
                    continue
                if t == target or t.startswith(target) or (len(t) >= 3 and t in target):
                    hit, method = i, "name"
                    break
            if hit is None and len(segs) == len(uniq):
                a, b = segs[uniq.index(r["unit_number"])]
                hit, method = seg_start(lects, a, b), "unit-order"
            if hit is None:
                best = (0, None)
                for a, b in segs:
                    name = clean_lecture(" ".join(lects[j]["title"] for j in range(a, min(a + 4, b + 1))))
                    sc = sim(target, name)
                    if sc > best[0]:
                        best = (sc, (a, b))
                if best[0] >= 0.40:
                    hit, method = seg_start(lects, *best[1]), f"segment-sim({best[0]:.2f})"
            if hit is not None:
                if "마무리" in lects[hit]["title"]:
                    so = seg_of(segs, hit)
                    if so:
                        hit = seg_start(lects, so[1], so[2])
                first = lects[hit]
                mno = re.match(r"\s*(\d+)\s*강", first["title"])
                base = clean_lecture(first["title"])
                so = seg_of(segs, hit)
                cnt = 0
                if so and seg_start(lects, so[1], so[2]) == hit and len(segs) > 1:
                    cnt = sum(1 for i in range(so[1], so[2] + 1) if "마무리" not in lects[i]["title"])
                else:
                    for j in range(hit, len(lects)):
                        t = clean_lecture(lects[j]["title"])
                        if not t:
                            continue
                        if t == base or t.startswith(base):
                            cnt += 1
                        else:
                            break
                rec["match"] = {
                    "course_id": cid, "course_title": c["title"], "method": method,
                    "lecture_no": int(mno.group(1)) if mno else None,
                    "lecture_title": first["title"], "lecture_count": cnt,
                    "url": COURSE_URL.format(cid=cid),
                }
            else:
                rec["reason"] = "EBS 강의 목록에서 단원 확인 안 됨"
            units.append(rec)

    # 출판사 표기만 다른 중복 단원은 같은 학기·과목의 유사 단원 결과를 재사용
    for r in units:
        if r["match"] or r["subject"] == "통합":
            continue
        best = (0, None)
        for o in units:
            if o is r or not o["match"]:
                continue
            if (o["grade"], o["semester"], o["subject"]) != (r["grade"], r["semester"], r["subject"]):
                continue
            sc = sim(clean_unit(r["unit_name"]), clean_unit(o["unit_name"]))
            if sc > best[0]:
                best = (sc, o)
        if best[0] >= 0.50:
            r["match"] = dict(best[1]["match"])
            r["match"]["method"] = f"dup-name({best[0]:.2f})"
            r.pop("reason", None)

    matched = [u for u in units if u["match"]]
    c_all = Counter(u["subject"] for u in units)
    c_ok = Counter(u["subject"] for u in matched)
    summary = {
        "rep_units": len(units), "matched_units": len(matched),
        "coverage_pct": round(len(matched) / len(units) * 100, 1),
        "unit_rows_total": sum(u["unit_rows"] for u in units),
        "unit_rows_matched": sum(u["unit_rows"] for u in matched),
        "row_coverage_pct": round(sum(u["unit_rows"] for u in matched) / sum(u["unit_rows"] for u in units) * 100, 1),
        "courses": len(detail),
        "by_subject": {s: {"units": c_all[s], "matched": c_ok.get(s, 0)} for s in sorted(c_all)},
        "unmatched_by_reason": dict(Counter(
            ("통합 교과 강좌 없음" if u["subject"] == "통합" else "기타") for u in units if not u["match"]
        )),
    }

    course_rows = []
    for cid, c in detail.items():
        m = re.search(r"만점왕 (국어|수학|사회|과학) ([1-6])-([12])$", c["title"])
        course_rows.append({
            "course_id": cid, "title": c["title"], "grade": int(m.group(2)), "semester": int(m.group(3)),
            "subject": m.group(1), "teacher": c["teacher"],
            "lecture_total": len([l for l in c["lectures"] if "오리엔테이션" not in l["title"]]),
            "url": COURSE_URL.format(cid=cid), "free": True, "platform": "EBS 초등사이트",
        })
    course_rows.sort(key=lambda x: (x["grade"], x["semester"], x["subject"]))

    src = {
        "name": "EBS 초등 만점왕 (2022 개정) 강좌",
        "site": "https://primary.ebs.co.kr",
        "series": SERIES_URL,
        "grade_list": "https://primary.ebs.co.kr/course/grade/list?clsfsSysId=21000011&menuClsfnId=25000025&menuPClsfnId=25000018&tab=<학년>s",
        "plan_file": os.path.relpath(plan_path, ROOT),
        "note": "강좌 페이지의 강의 목록 HTML을 파싱해 단원명과 강의 제목을 대조했다.",
    }
    playback = ("만점왕은 EBS 초등의 무료 강좌다. 로그인 없이 강좌 페이지에서 강의별 5분 미리보기만 되고, "
                "무료 회원 로그인 후 [학습방담기]를 하면 전체 강의를 볼 수 있다.")

    out_units = []
    for u in sorted(units, key=lambda x: (x["grade"], x["semester"], x["subject"], x["unit_number"])):
        row = {k: u[k] for k in ("grade", "semester", "subject", "unit_number", "unit_name", "rep_unit_id",
                                 "publisher", "unit_rows", "target_unit_ids", "topics")}
        if u["match"]:
            m = u["match"]
            row.update({
                "course_id": m["course_id"], "course_title": m["course_title"], "lecture_no": m["lecture_no"],
                "lecture_title": m["lecture_title"], "unit_lecture_count": m["lecture_count"],
                "url": m["url"], "match_method": m["method"],
            })
        else:
            row.update({"lecture_no": None, "lecture_title": None, "url": None, "match_method": None, "note": u.get("reason")})
        out_units.append(row)

    os.makedirs(os.path.join(ROOT, "scripts/out"), exist_ok=True)
    os.makedirs(os.path.join(ROOT, "public/data"), exist_ok=True)
    full = {"generated_at": datetime.date.today().isoformat(), "source": src,
            "playback_note": playback, "summary": summary, "courses": course_rows, "units": out_units}
    json.dump(full, open(os.path.join(ROOT, "scripts/out/ebs-lecture-links.json"), "w", encoding="utf-8"),
              ensure_ascii=False, indent=1)
    json.dump({cid: {"title": c["title"], "lectures": [l["title"] for l in c["lectures"]]} for cid, c in detail.items()},
              open(os.path.join(ROOT, "scripts/out/ebs-lecture-courses.json"), "w", encoding="utf-8"),
              ensure_ascii=False, indent=1)

    compact = {"updated": full["generated_at"], "source": src["name"], "playback_note": playback, "units": {}}
    for e in out_units:
        if not e["url"]:
            continue
        key = f"{e['grade']}-{e['semester']}-{e['subject']}-{clean_unit(e['unit_name'])}"
        compact["units"][key] = {"no": e["lecture_no"], "title": e["lecture_title"], "url": e["url"],
                                 "course": e["course_title"], "count": e["unit_lecture_count"]}
    json.dump(compact, open(os.path.join(ROOT, "public/data/ebs-lecture-links.json"), "w", encoding="utf-8"),
              ensure_ascii=False, separators=(",", ":"))

    print(json.dumps(summary, ensure_ascii=False, indent=1))


if __name__ == "__main__":
    main()
