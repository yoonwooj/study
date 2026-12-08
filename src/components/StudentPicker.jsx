export default function StudentPicker({ students = [], onSelect, onLogout, guardianName = '' }) {
  return (
    <div className="app login student-picker-page" data-subject="kor">
      <main className="page">
        <section className="hero signup-hero">
          <small>FAMILY LEARNING</small>
          <b>학습할 자녀를 선택해 주세요</b>
          <p>{guardianName ? guardianName + ' 보호자 계정' : '보호자 계정'}으로 등록된 자녀입니다.</p>
        </section>
        <section className="card student-picker-card">
          <div className="student-picker-list">
            {students.map((student) => (
              <button type="button" className="student-picker-item" key={student.id} onClick={() => onSelect(student)}>
                <span className="student-picker-avatar">🎒</span>
                <span className="student-picker-info">
                  <strong>{student.display_name}</strong>
                  <small>{student.school_name} · {student.grade}학년</small>
                </span>
                <span className="student-picker-arrow">›</span>
              </button>
            ))}
          </div>
          <p className="signup-note">자녀를 선택하면 해당 자녀의 학습 진도와 오답노트, 학습 기록이 별도로 표시됩니다.</p>
          <button type="button" className="student-picker-logout" onClick={onLogout}>로그아웃</button>
        </section>
      </main>
    </div>
  )
}
