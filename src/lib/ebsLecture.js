// 단원별 EBS 개념 강의 링크 조회.
// 데이터는 public/data/ebs-lecture-links.json(scripts/ebs-lecture-links.py가 생성)에서 읽는다.
// 키 규칙: `${학년}-${학기}-${과목}-${단원명 정규화}` — 정규화는 스크립트의 clean_unit과 같아야 한다.

let cache = null
let pending = null

export function normalizeUnitName(name) {
  let s = String(name || '').replace(/\u00a0/g, ' ')
  s = s.replace(/^\s*\d+단원\s*마무리\s*[_:]?\s*/, '')
  s = s.replace(/\(BOOK\s*\d[^)]*\)/gi, '')
  s = s.replace(/수행 평가 미리보기|문해력 쑥쑥|학교 시험 만점왕/g, '')
  s = s.replace(/[①②③④⑤⑥⑦⑧⑨⑩]/g, '')
  s = s.replace(/_?\s*BOOK\s*\d/gi, '')
  s = s.replace(/,\s*\d+\s*$/, '')
  s = s.trim().replace(/\(\s*(\d+)\s*\)\s*$/, '$1')
  return s.replace(/[\s.,·・'"“”‘’~\-–—_/|:;!?]/g, '')
}

export function loadEbsLectureLinks() {
  if (cache) return Promise.resolve(cache)
  if (pending) return pending
  const url = `${import.meta.env.BASE_URL || '/'}data/ebs-lecture-links.json`
  pending = fetch(url)
    .then((response) => (response.ok ? response.json() : null))
    .then((data) => {
      cache = data && data.units ? data : null
      pending = null
      return cache
    })
    .catch(() => {
      pending = null
      return null
    })
  return pending
}

// 화면에 보여 줄 짧은 강의 제목: '20강 옛날과 오늘날의 풍습(1)_Book1' → '옛날과 오늘날의 풍습'
// (앞의 강의 번호·단원 번호, 뒤의 교재 표기·회차 표시만 덜어내고 내용은 그대로 둡니다.)
export function lectureLabel(lecture) {
  if (!lecture) return ''
  let s = String(lecture.title || '')
  s = s.replace(/_?\s*BOOK\s*\d/gi, '')
  s = s.replace(/^\s*\d+\s*강\s*[).]?\s*/, '')
  s = s.replace(/^\s*\d+\s*\.\s*/, '')
  s = s.replace(/\s*\(\s*\d+\s*\)\s*$/, '')
  return s.trim()
}

// 학기가 아직 정해지지 않은 화면에서는 두 학기를 차례로 찾는다.
export function findUnitLecture(links, { grade, semester, subject, unitName } = {}) {
  if (!links || !links.units || !grade || !subject || !unitName) return null
  const key = normalizeUnitName(unitName)
  const semesters = semester ? [Number(semester)] : [1, 2]
  for (const sem of semesters) {
    const found = links.units[`${Number(grade)}-${sem}-${subject}-${key}`]
    if (found) return found
  }
  return null
}
