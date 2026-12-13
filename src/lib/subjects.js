// 학년별로 보이는 과목: 1·2학년은 국어·수학·통합, 3~6학년은 국어·사회·과학
export const subjectsFor = (grade) => (grade <= 2 ? ['국어', '수학', '통합'] : ['국어', '사회', '과학'])
export const defaultSubject = (grade) => (grade <= 2 ? '통합' : '국어')

// 화면에 보이는 과목 이름을 그대로 Supabase textbook_units.subject 값으로 씁니다.
export const dbSubject = (label) => String(label ?? '').trim()
