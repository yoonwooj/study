import { useEffect, useState } from 'react'
import { SUBJECTS } from '../curriculum.js'
import { fmt } from '../lib/quiz.js'

const SUBJECT_NAMES = {
  kor: '국어',
  math: '수학',
  mor: '도덕',
  soc: '사회',
  sci: '과학',
  eth: '바른생활',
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
  onClear,
  onSubjectChange,
}) {
  const activeGrade = Number(initialGrade) || 1
  const activeSemester = Number(initialSemester) === 2 ? 2 : 1
  const allowedSubjects = GRADE_SUBJECT_CODES[activeGrade] || GRADE_SUBJECT_CODES[1]

  const [selectedSubj, setSelectedSubj] = useState(() => {
    const normalized = normalizeSubjCode(subj, activeGrade)
    return allowedSubjects.includes(normalized) ? normalized : allowedSubjects[0]
  })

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
          <p className="sub">아직 {labelOfSubject(selectedSubj, activeGrade)} 학습 기록이 없어요.</p>
        </section>
      )}
    </main>
  )
}
