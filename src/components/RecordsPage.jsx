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
  onClear,
}) {
  const activeGrade = Number(initialGrade) || 1
  const activeSemester = Number(initialSemester) === 2 ? 2 : 1
  const allowedSubjects = GRADE_SUBJECT_CODES[activeGrade] || GRADE_SUBJECT_CODES[1]

  const semesterRecords = records.filter(
    (r) => Number(r.g) === activeGrade && Number(r.s) === activeSemester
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
  return (
    <main className="page">
      <section className="hero">
        <small>{activeGrade}학년 · {activeSemester}학기</small>
        <b>과목별 학습 기록</b>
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

      {semesterRecords.length > 0 && (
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
      )}
      {semesterRecords.length === 0 && (
        <section className="card">
          <h2>최근 학습 기록</h2>
          <p className="sub">아직 저장된 학습 기록이 없어요.</p>
        </section>
      )}
    </main>
  )
}
