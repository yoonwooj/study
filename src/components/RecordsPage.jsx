import { useEffect, useMemo, useState } from 'react'
import { SUBJECTS } from '../curriculum.js'
import { fmt } from '../lib/quiz.js'
import { fetchStudentRecords } from '../lib/supabase.js'

const SUBJECT_NAMES = {
  kor: '국어',
  math: '수학',
  mor: '도덕',
  soc: '사회',
  sci: '과학',
  eth: '도덕',
  eng: '영어',
  int: '통합',
}

const GRADE_SUBJECT_CODES = {
  1: ['kor', 'math', 'int'],
  2: ['kor', 'math', 'int'],
  3: ['kor', 'soc', 'sci'],
  4: ['kor', 'soc', 'sci'],
  5: ['kor', 'soc', 'sci'],
  6: ['kor', 'soc', 'sci'],
}

const KIND_LABELS = {
  daily: '일반 학습',
  unit_review: '단원평가',
  vacation_review: '방학 총복습',
}

const normalizeSubjCode = (code, grade) => {
  if (!code) return 'kor'
  if (code === 'mor' || code === 'eth') return Number(grade) <= 2 ? 'int' : 'eth'
  return code
}

const matchesSubj = (recordSubj, selectedSubj, grade) => {
  const normalizedRecord = normalizeSubjCode(recordSubj, grade)
  const normalizedSelected = normalizeSubjCode(selectedSubj, grade)
  return normalizedRecord === normalizedSelected
}

const labelOfSubject = (code, grade) => {
  if (code === 'int') return '통합'
  if (code === 'eth' || code === 'mor') return '도덕'
  return SUBJECTS[code] || SUBJECT_NAMES[code] || code || '과목'
}

// 예전 기기 기록에는 단원평가·방학 총복습도 kind:'daily'로 저장돼 있어 이름표로 종류를 되살립니다.
const inferKind = (record) => {
  if (record.kind === 'unit_review' || record.kind === 'vacation_review') return record.kind
  const label = String(record.label || '')
  if (label.includes('단원평가')) return 'unit_review'
  if (label.includes('방학 총복습')) return 'vacation_review'
  return 'daily'
}

const normalizeRecord = (record, index) => {
  const createdAt = record.createdAt ? new Date(record.createdAt).getTime() : 0
  return {
    sessionId: record.sessionId || record.id || null,
    subj: record.subj || 'kor',
    g: Number(record.g),
    s: Number(record.s) || 1,
    kind: inferKind(record),
    unitKey: record.unitKey == null ? null : String(record.unitKey),
    unitName: record.unitName || null,
    label: record.label || '',
    score: Number(record.score) || 0,
    total: Number(record.total) || 0,
    at: Number(record.at) || createdAt || 0,
    partial: record.partial === true,
    localKey: `${record.sessionId || record.id || 'local'}-${index}`,
  }
}

const recordTitle = (record) => {
  if (record.kind === 'vacation_review') return record.s === 1 ? '여름방학 총복습' : '겨울방학 총복습'
  if (record.kind === 'unit_review') {
    return record.unitName ? `${record.unitName} 단원평가` : (record.label || '단원평가')
  }
  return record.label || '오늘의 학습'
}

export default function RecordsPage({
  subj,
  initialGrade = 1,
  initialSemester = 1,
  records,
  accessToken,
  studentId,
  onClear,
  onSubjectChange,
}) {
  // 서버(현재 학년·학기의 일반 학습·단원평가·방학 총복습 기록). 받아 오기 전에는 기기 기록을 씁니다.
  const [server, setServer] = useState(null)
  const [serverLoading, setServerLoading] = useState(false)
  const [serverError, setServerError] = useState('')

  const activeGrade = Number(server?.grade) || Number(initialGrade) || 1
  const allowedSubjects = GRADE_SUBJECT_CODES[activeGrade] || GRADE_SUBJECT_CODES[1]

  const [selectedSubj, setSelectedSubj] = useState(() => {
    const normalized = normalizeSubjCode(subj, activeGrade)
    return allowedSubjects.includes(normalized) ? normalized : allowedSubjects[0]
  })

  // [2026-12-16 주석 처리] 월간 학습결과표 — 화면에서 잠시 감춥니다. 다시 켜려면 아래 '// ' 를 지우면 됩니다.
  //   // 월간 학습결과표: 한 달 기록을 서버에서 집계해 카톡·이메일로 보낼 수 있는 링크를 만듭니다.
  //   const currentMonth = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Seoul' }).slice(0, 7)
  //   const reportMonths = Array.from({ length: 12 }, (_, index) => {
  //     const date = new Date()
  //     date.setDate(1)
  //     date.setMonth(date.getMonth() - index)
  //     const value = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`
  //     return { value, label: `${date.getFullYear()}년 ${date.getMonth() + 1}월` }
  //   })
  //   const [reportMonth, setReportMonth] = useState(currentMonth)
  //   const [reportState, setReportState] = useState({ loading: false, error: '', link: '', copied: false })
  //   const canCreateReport = Boolean(accessToken && studentId)
  //
  //   const createReport = async () => {
  //     if (!canCreateReport || reportState.loading) return
  //     setReportState({ loading: true, error: '', link: '', copied: false })
  //     try {
  //       const response = await fetch('/api/report/create', {
  //         method: 'POST',
  //         headers: { 'content-type': 'application/json', authorization: `Bearer ${accessToken}` },
  //         body: JSON.stringify({ student_id: studentId, year_month: reportMonth }),
  //       })
  //       const data = await response.json().catch(() => ({}))
  //       if (!response.ok) throw new Error(data.error || '결과표 링크를 만들지 못했어요.')
  //       setReportState({ loading: false, error: '', link: data.path || data.url || '', copied: false })
  //     } catch (error) {
  //       setReportState({ loading: false, error: error.message || '결과표 링크를 만들지 못했어요.', link: '', copied: false })
  //     }
  //   }
  //   const copyReportLink = async () => {
  //     if (!reportState.link) return
  //     try {
  //       const absolute = new URL(reportState.link, window.location.origin).href
  //       await navigator.clipboard.writeText(absolute)
  //       setReportState((prev) => ({ ...prev, copied: true }))
  //     } catch { /* 클립보드를 쓸 수 없는 환경은 링크 열기로 안내 */ }
  //   }

  useEffect(() => {
    const normalized = normalizeSubjCode(subj, activeGrade)
    if (allowedSubjects.includes(normalized)) {
      setSelectedSubj(normalized)
    } else if (!allowedSubjects.includes(selectedSubj)) {
      setSelectedSubj(allowedSubjects[0])
    }
  }, [subj, activeGrade])

  // 기록은 기기 저장소가 아니라 서버 세션(일반 학습·단원평가·방학 총복습)에서 받아
  // 다른 기기에서 푼 기록까지 빠짐없이 합칩니다. 실패하면 기기에 남은 기록을 그대로 보여 줍니다.
  useEffect(() => {
    if (!accessToken || !studentId) {
      setServer(null)
      setServerError('')
      setServerLoading(false)
      return undefined
    }
    let alive = true
    setServerLoading(true)
    setServerError('')
    fetchStudentRecords(accessToken, studentId)
      .then((data) => { if (alive && data?.ok !== false) setServer(data) })
      .catch((error) => {
        if (!alive) return
        setServer(null)
        setServerError(error.message || '학습 기록을 불러오지 못했습니다.')
      })
      .finally(() => { if (alive) setServerLoading(false) })
    return () => { alive = false }
  }, [accessToken, studentId])

  const handleSelectSubj = (code) => {
    setSelectedSubj(code)
    if (onSubjectChange) onSubjectChange(code)
  }

  // 학기 탭은 학생이 학습 범위에서 처음 고른(현재 진행 중인) 학기 하나만 보여 줍니다.
  // 방학이 끝나 다음 학기로 넘어가면 서버의 학습 범위도 새 학기로 옮겨져 탭이 함께 바뀝니다.
  const subjectName = labelOfSubject(selectedSubj, activeGrade)
  const serverSemester = Number(server?.semesters?.[subjectName]) || Number(server?.semester) || 0
  const activeSemester = [1, 2].includes(serverSemester)
    ? serverSemester
    : ([1, 2].includes(Number(initialSemester)) ? Number(initialSemester) : 1)

  const mergedRecords = useMemo(() => {
    const items = []
    const byKey = new Map()
    const localList = Array.isArray(records) ? records : []
    localList.forEach((record, index) => {
      const item = normalizeRecord(record, index)
      const key = item.sessionId ? `s:${item.sessionId}` : `l:${item.localKey}`
      byKey.set(key, item)
      items.push(key)
    })
    // 서버에서 받은 완료 세션을 합칩니다. 같은 세션은 서버의 점수·종류를 우선합니다.
    ;(server?.records || []).forEach((record, index) => {
      const item = normalizeRecord(record, `server-${index}`)
      const key = item.sessionId ? `s:${item.sessionId}` : `sv:${index}`
      if (byKey.has(key)) {
        byKey.set(key, item)
        return
      }
      byKey.set(key, item)
      items.push(key)
    })
    // 단원평가 완료 기록이 student_unit_progress에만 있고 세션이 없으면(누락) 함께 보여 줍니다.
    ;(server?.progress || []).forEach((progress, index) => {
      if (progress.reviewStatus !== 'done' || progress.reviewScore == null) return
      const sameUnit = (item) => item.kind === 'unit_review'
        && item.g === activeGrade
        && item.s === progress.semester
        && normalizeSubjCode(item.subj, activeGrade) === normalizeSubjCode(progress.subj, activeGrade)
        && ((item.unitKey && progress.unitKey && item.unitKey === progress.unitKey)
          || (progress.unitName && item.unitName === progress.unitName)
          || (!item.unitKey && !progress.unitKey && item.label && progress.unitName && item.label.includes(progress.unitName)))
      if ([...byKey.values()].some(sameUnit)) return
      const key = `p:${progress.semester}:${progress.subject}:${progress.unitKey || index}`
      byKey.set(key, {
        sessionId: null,
        subj: progress.subj || 'kor',
        g: activeGrade,
        s: Number(progress.semester) || 1,
        kind: 'unit_review',
        unitKey: progress.unitKey || null,
        unitName: progress.unitName || null,
        label: `${progress.unitName || '단원'} 단원평가`,
        score: Number(progress.reviewScore) || 0,
        total: Number(progress.reviewTotal) || 20,
        at: progress.reviewDoneAt ? new Date(progress.reviewDoneAt).getTime() || 0 : 0,
        partial: false,
        localKey: key,
      })
      items.push(key)
    })
    return items.map((key) => byKey.get(key))
  }, [records, server, activeGrade])

  const semesterRecords = mergedRecords.filter(
    (record) => record.g === activeGrade && record.s === activeSemester
  )
  const subjectRecords = semesterRecords
    .filter((record) => matchesSubj(record.subj, selectedSubj, activeGrade))
    .sort((a, b) => b.at - a.at)
  const totalQuestions = subjectRecords.reduce((sum, record) => sum + (Number(record.total) || 0), 0)
  const totalCorrect = subjectRecords.reduce((sum, record) => sum + (Number(record.score) || 0), 0)
  const averageAccuracy = totalQuestions > 0
    ? Math.round((totalCorrect / totalQuestions) * 100)
    : null
  const kindCounts = subjectRecords.reduce((acc, record) => {
    acc[record.kind] = (acc[record.kind] || 0) + 1
    return acc
  }, { daily: 0, unit_review: 0, vacation_review: 0 })
  const canUseLocalOnly = !server && !serverLoading

  return (
    <main className="page" data-subject={selectedSubj}>
      <section className="hero" data-subject={selectedSubj}>
        <small>{activeGrade}학년 · {activeSemester}학기</small>
        <b>{labelOfSubject(selectedSubj, activeGrade)} 학습 기록</b>
      </section>

      <section className="sel">
        <div className="sel-row">
          <span className="lbl">학기</span>
          <div className="seg semester-lock" role="group" aria-label="학기 선택">
            {[1, 2].map((semester) => (
              <button
                type="button"
                key={semester}
                aria-pressed={activeSemester === semester}
                disabled={activeSemester !== semester}
                aria-disabled={activeSemester !== semester}
              >
                {semester}학기
              </button>
            ))}
          </div>
        </div>
        <div className="sel-row">
          <div className="subject-pills" role="group" aria-label="과목 선택">
            {allowedSubjects.map((code) => (
              <button
                type="button"
                key={code}
                data-theme={code === 'mor' ? 'eth' : code}
                aria-pressed={selectedSubj === code}
                onClick={() => handleSelectSubj(code)}
              >
                {labelOfSubject(code, activeGrade)}
              </button>
            ))}
          </div>
        </div>
      </section>

      {serverError && <p className="err" role="alert">{serverError}</p>}

      {subjectRecords.length > 0 ? (
        <>
          <section className="card">
            <h2>전체 학습 현황</h2>
            <div className="grid">
              <div className="cell">
                <small>누적 학습 횟수</small>
                <b>{subjectRecords.length}회</b>
              </div>
              <div className="cell">
                <small>평균 정답률</small>
                <b>{averageAccuracy === null ? '-' : `${averageAccuracy}%`}</b>
              </div>
            </div>
            <p className="sub">
              일반 학습 {kindCounts.daily}회 · 단원평가 {kindCounts.unit_review}회 · 방학 총복습 {kindCounts.vacation_review}회
            </p>
          </section>

          <section className="card">
            <h2>과목별 학습 현황</h2>
            <ul className="hist">
              <li>
                <div>
                  <b>{labelOfSubject(selectedSubj, activeGrade)}</b>
                  <small>학습 {subjectRecords.length}회 · 단원평가 {kindCounts.unit_review}회 · 방학 총복습 {kindCounts.vacation_review}회</small>
                </div>
                <strong>{averageAccuracy === null ? '-' : `${averageAccuracy}%`}</strong>
              </li>
            </ul>
            {canUseLocalOnly && (
              <button type="button" className="btn ghost block" onClick={onClear}>
                기록 지우기
              </button>
            )}
          </section>

          <section className="card">
            <h2>최근 학습 기록</h2>
            <ul className="hist record-list">
              {subjectRecords.map((record) => (
                <li key={record.sessionId || record.localKey}>
                  <div>
                    <b>{recordTitle(record)}</b>
                    <small>
                      {KIND_LABELS[record.kind] || '일반 학습'}
                      {record.at ? ` · ${fmt(record.at)}` : ''}
                      {record.partial ? ' · 중간 종료' : ''}
                    </small>
                  </div>
                  <strong>{record.score}/{record.total}</strong>
                </li>
              ))}
            </ul>
          </section>
        </>
      ) : (
        <section className="card">
          <h2>최근 학습 기록</h2>
          <p className="sub">
            {serverLoading && !server
              ? '학습 기록을 불러오는 중…'
              : `아직 ${labelOfSubject(selectedSubj, activeGrade)} ${activeSemester}학기 학습 기록이 없어요.`}
          </p>
          {canUseLocalOnly && onClear && (
            <button type="button" className="btn ghost block" onClick={onClear}>
              기록 지우기
            </button>
          )}
        </section>
      )}

      {/* [2026-12-16 주석 처리] 월간 학습결과표 — 화면에 나오지 않게 잠시 감춥니다. 다시 켜려면 이 주석을 풀면 됩니다.

      {canCreateReport && (
        <section className="card report-create">
          <h2>월간 학습결과표</h2>
          <p className="sub">한 달 동안 푼 문제와 정답률, 잘한 단원과 보완할 단원을 한 장으로 정리해 드려요.</p>
          <div className="report-create-row">
            <label>
              <span>기준 월</span>
              <select value={reportMonth} onChange={(event) => { setReportMonth(event.target.value); setReportState({ loading: false, error: '', link: '', copied: false }) }} aria-label="결과표 기준 월">
                {reportMonths.map((month) => <option key={month.value} value={month.value}>{month.label}</option>)}
              </select>
            </label>
            <button type="button" className="btn" onClick={createReport} disabled={reportState.loading}>
              {reportState.loading ? '만드는 중…' : '결과표 만들기'}
            </button>
          </div>
          {reportState.error && <p className="err" role="alert">{reportState.error}</p>}
          {reportState.link && (
            <div className="report-create-link">
              <a href={reportState.link} target="_blank" rel="noreferrer">결과표 열기</a>
              <button type="button" onClick={copyReportLink}>{reportState.copied ? '복사했어요' : '링크 복사'}</button>
            </div>
          )}
        </section>
      )}
      */}
    </main>
  )
}
