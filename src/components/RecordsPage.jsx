import { useEffect, useState } from 'react'
import { SUBJECTS } from '../curriculum.js'
import { fmt } from '../lib/quiz.js'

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
  const activeGrade = Number(initialGrade) || 1

  // 학습 중인 학기를 기본으로 보여 주되, 기록 탭에서는 1·2학기를 직접 전환해 볼 수 있습니다.
  const recordsSemesters = () => [1, 2].filter((s) => records.some((r) => Number(r.g) === activeGrade && Number(r.s) === s))
  const [viewSemester, setViewSemester] = useState(() => {
    const locked = Number(initialSemester)
    const filled = recordsSemesters()
    if ([1, 2].includes(locked) && filled.includes(locked)) return locked
    if (filled.length) return Math.max(...filled)
    return [1, 2].includes(locked) ? locked : 1
  })
  const activeSemester = viewSemester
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

  const handleSelectSubj = (code) => {
    setSelectedSubj(code)
    if (onSubjectChange) onSubjectChange(code)
  }

  const semesterRecords = records.filter(
    (r) => Number(r.g) === activeGrade && Number(r.s) === activeSemester
  )
  const subjectRecords = semesterRecords.filter(
    (r) => matchesSubj(r.subj, selectedSubj, activeGrade)
  )
  const totalQuestions = subjectRecords.reduce((sum, r) => sum + (Number(r.total) || 0), 0)
  const totalCorrect = subjectRecords.reduce((sum, r) => sum + (Number(r.score) || 0), 0)
  const averageAccuracy = totalQuestions > 0
    ? Math.round((totalCorrect / totalQuestions) * 100)
    : null

  return (
    <main className="page" data-subject={selectedSubj}>
      <section className="hero" data-subject={selectedSubj}>
        <small>{activeGrade}학년 · {activeSemester}학기</small>
        <b>{labelOfSubject(selectedSubj, activeGrade)} 학습 기록</b>
      </section>

      <section className="sel">
        <div className="sel-row">
          <span className="lbl">학기</span>
          <div className="seg" role="group" aria-label="학기 선택">
            {[1, 2].map((semester) => (
              <button
                type="button"
                key={semester}
                aria-pressed={activeSemester === semester}
                onClick={() => setViewSemester(semester)}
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
          </section>

          <section className="card">
            <h2>과목별 학습 현황</h2>
            <ul className="hist">
              <li>
                <div>
                  <b>{labelOfSubject(selectedSubj, activeGrade)}</b>
                  <small>학습 {subjectRecords.length}회</small>
                </div>
                <strong>{averageAccuracy === null ? '-' : `${averageAccuracy}%`}</strong>
              </li>
            </ul>
            <button type="button" className="btn ghost block" onClick={onClear}>
              기록 지우기
            </button>
          </section>
        </>
      ) : (
        <section className="card">
          <h2>최근 학습 기록</h2>
          <p className="sub">아직 {labelOfSubject(selectedSubj, activeGrade)} {activeSemester}학기 학습 기록이 없어요.</p>
          {recordsSemesters().filter((semester) => semester !== activeSemester).length > 0 && (
            <button type="button" className="btn ghost block" onClick={() => setViewSemester(activeSemester === 1 ? 2 : 1)}>
              {activeSemester === 1 ? '2학기' : '1학기'} 기록 보기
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
