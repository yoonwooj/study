import { useEffect, useState } from 'react'
import { SUBJECTS } from '../curriculum.js'
import { fmt, recTitle } from '../lib/quiz.js'

const SUBJECT_NAMES = {
  kor: '국어',
  mor: '도덕',
  soc: '사회',
  sci: '과학',
  eth: '바른생활',
  eng: '영어',
  int: '통합',
}

const GRADE_SUBJECT_CODES = {
  1: ['kor', 'int', 'eth'],
  2: ['kor', 'int', 'eth'],
  3: ['kor', 'soc', 'sci'],
  4: ['kor', 'soc', 'sci'],
  5: ['kor', 'soc', 'sci'],
  6: ['kor', 'soc', 'sci'],
}

const normalizeSubjCode = (code, grade) => {
  if (!code) return 'kor'
  if (code === 'mor') return Number(grade) <= 2 ? 'int' : 'eth'
  return code
}

const matchesSubj = (recordSubj, selectedSubj, grade) => {
  const normRecord = normalizeSubjCode(recordSubj, grade)
  const normSelected = normalizeSubjCode(selectedSubj, grade)
  if (normRecord === normSelected) return true
  if ((selectedSubj === 'int' || selectedSubj === 'eth') && recordSubj === 'mor') {
    return Number(grade) <= 2
  }
  return false
}

const labelOfSubject = (code, grade) => {
  if (code === 'eth') return Number(grade) <= 2 ? '바른생활' : '도덕'
  if (code === 'mor') return Number(grade) <= 2 ? '바른생활' : '도덕'
  return SUBJECTS[code] || SUBJECT_NAMES[code] || code || '과목'
}

export default function RecordsPage({
  subj,
  initialGrade = 1,
  initialSemester = 1,
  records,
  coreBest,
  onClear,
  onSubjectChange,
}) {
  const activeGrade = Number(initialGrade) || 1
  const activeSemester = Number(initialSemester) === 2 ? 2 : 1
  const allowedSubjects = GRADE_SUBJECT_CODES[activeGrade] || GRADE_SUBJECT_CODES[1]

  const [selectedSubj, setSelectedSubj] = useState(() => {
    const norm = normalizeSubjCode(subj, activeGrade)
    return allowedSubjects.includes(norm) ? norm : allowedSubjects[0]
  })

  useEffect(() => {
    const nextAllowed = GRADE_SUBJECT_CODES[activeGrade] || GRADE_SUBJECT_CODES[1]
    const norm = normalizeSubjCode(subj, activeGrade)
    if (nextAllowed.includes(norm)) {
      setSelectedSubj(norm)
    } else if (!nextAllowed.includes(selectedSubj)) {
      const fallback = nextAllowed[0]
      setSelectedSubj(fallback)
      if (onSubjectChange) onSubjectChange(fallback)
    }
  }, [activeGrade, subj])

  const handleSelectSubj = (code) => {
    setSelectedSubj(code)
    if (onSubjectChange) onSubjectChange(code)
  }

  const semesterRecords = records.filter(
    (r) => Number(r.g) === activeGrade && Number(r.s) === activeSemester
  )
  const filteredRecords = semesterRecords.filter(
    (r) => matchesSubj(r.subj, selectedSubj, activeGrade)
  )
  const totalQuestions = semesterRecords.reduce((sum, r) => sum + (Number(r.total) || 0), 0)
  const totalCorrect = semesterRecords.reduce((sum, r) => sum + (Number(r.score) || 0), 0)
  const averageAccuracy = totalQuestions > 0
    ? Math.round((totalCorrect / totalQuestions) * 100)
    : null
  const subjectStats = allowedSubjects.map((code) => {
    const subjectRecords = semesterRecords.filter((r) => matchesSubj(r.subj, code, activeGrade))
    const questions = subjectRecords.reduce((sum, r) => sum + (Number(r.total) || 0), 0)
    const correct = subjectRecords.reduce((sum, r) => sum + (Number(r.score) || 0), 0)
    return {
      code,
      count: subjectRecords.length,
      accuracy: questions > 0 ? Math.round((correct / questions) * 100) : null,
    }
  })
  const recentRecords = [...semesterRecords]
    .sort((a, b) => Number(b.at || 0) - Number(a.at || 0))
    .slice(0, 15)

  return (
    <main className="page" data-subject={selectedSubj}>
      <section className="hero" data-subject={selectedSubj}>
        <small>{activeGrade}학년 · {activeSemester}학기</small>
        <b>과목별 학습 기록</b>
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

      <section className="card">
        <h2>전체 학습 현황</h2>
        <div className="grid">
          <div className="cell">
            <small>누적 학습 횟수</small>
            <b>{semesterRecords.length}회</b>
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
          {subjectStats.map((item) => (
            <li key={item.code}>
              <div>
                <b>{labelOfSubject(item.code, activeGrade)}</b>
                <small>학습 {item.count}회</small>
              </div>
              <strong>{item.accuracy === null ? '-' : `${item.accuracy}%`}</strong>
            </li>
          ))}
        </ul>
      </section>

      <section className="card">
        <h2>최근 학습 기록</h2>
        {recentRecords.length === 0 ? (
          <p className="sub">아직 저장된 학습 기록이 없어요.</p>
        ) : (
          <ul className="hist">
            {recentRecords.map((r, k) => (
              <li key={r.at ? `${r.at}-${k}` : k}>
                <div>
                  <b>{labelOfSubject(normalizeSubjCode(r.subj, activeGrade), activeGrade)} · {recTitle(r)}</b>
                  <small>{fmt(r.at)} · {r.label}</small>
                </div>
                <strong>{r.score}/{r.total}</strong>
              </li>
            ))}
          </ul>
        )}
        {semesterRecords.length > 0 && (
          <button type="button" className="btn ghost block" onClick={onClear}>
            기록 지우기
          </button>
        )}
      </section>
    </main>
  )
}
