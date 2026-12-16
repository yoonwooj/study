const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL
const SUPABASE_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY

function config() {
  if (!SUPABASE_URL || !SUPABASE_KEY) {
    throw new Error('.env 파일에 VITE_SUPABASE_URL과 VITE_SUPABASE_ANON_KEY를 설정해 주세요.')
  }
}
async function rest(path, params = {}) {
  config()
  const url = new URL(`${SUPABASE_URL}/rest/v1/${path}`)
  Object.entries(params).forEach(([k, v]) => url.searchParams.set(k, String(v)))
  const response = await fetch(url, {
    headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}` }
  })
  const body = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(body.message || body.error || `Supabase 요청 실패 (${response.status})`)
  return body
}
async function studentQuizRequest(accessToken, body) {
  config()
  const endpoint = '/api/student-daily-quiz'
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: {
      apikey: SUPABASE_KEY,
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  })
  const data = await response.json().catch(() => ({}))
  if (!response.ok) {
    const error = new Error(data.error || '학습 요청을 처리하지 못했습니다.')
    error.status = response.status
    throw error
  }
  return data
}
export async function fetchCatalogUnits({ grade, semester, subject }) {
  const rows = await rest('textbook_units', {
    select: 'id,grade,semester,publisher,subject,unit_number,unit_name,learning_goal,verification_status,source_note,catalog_record_id',
    grade: `eq.${grade}`,
    semester: `eq.${semester}`,
    subject: `eq.${subject}`,
    order: 'publisher.asc,unit_number.asc'
  })
  return rows.filter((row) => !['TEST-SEED', '테스트용(임시)'].includes(row.publisher))
}
export async function fetchStudentLearningCatalog(accessToken, { grade, semester, subject, studentId }) {
  return studentQuizRequest(accessToken, { action: 'catalog', grade, semester, subject, student_id: studentId })
}
export async function fetchStudentLearningRanges(accessToken, grade, studentId) {
  return studentQuizRequest(accessToken, { action: 'get_ranges', grade, student_id: studentId })
}
// 오늘의 학습 상태(단원 학습 / 단원평가 7일 / 방학 총복습)와 지금 배울 단원·장을 받아 옵니다.
export async function fetchStudentQuizPlan(accessToken, { grade, subject, semester = null, studentId }) {
  return studentQuizRequest(accessToken, {
    action: 'plan', grade, subject, semester, student_id: studentId,
  })
}
// 기록 페이지: 현재 학년·학기에 쌓인 일반 학습·단원평가·방학 총복습 기록을 서버에서 모아 옵니다.
export async function fetchStudentRecords(accessToken, studentId) {
  return studentQuizRequest(accessToken, { action: 'records', student_id: studentId })
}
// 방학 현황: 한 학기가 끝난 과목이 있는지, 그 학기의 방학 기간이 저장되어 있는지.
export async function fetchStudentVacationOverview(accessToken, { grade, studentId }) {
  return studentQuizRequest(accessToken, { action: 'vacation', grade, student_id: studentId })
}
// 방학 기간 저장: 시작일·종료일(YYYY-MM-DD). 종료일이 지나면 다음 학기로 넘어갑니다.
export async function saveStudentVacationPeriod(accessToken, { grade, semester, startDate, endDate, studentId }) {
  return studentQuizRequest(accessToken, {
    action: 'save_vacation', grade, semester, start_date: startDate, end_date: endDate, student_id: studentId,
  })
}
export async function saveStudentLearningRange(accessToken, { grade, semester, subject, unitId, topicName, studentId }) {
  return studentQuizRequest(accessToken, {
    action: 'save_range', grade, semester, subject, unit_id: unitId, topic_name: topicName, student_id: studentId,
  })
}
// 테스트 계정(test0101~test0602) 전용: 학습 범위·오늘 푼 세션·단원 진도를 초기화해
// 7일(주 단위) 잠금을 기다리지 않고 바로 단원·장을 다시 고를 수 있게 합니다.
export async function resetStudentLearningRange(accessToken, { studentId }) {
  return studentQuizRequest(accessToken, { action: 'reset_range', student_id: studentId })
}
export async function startStudentDailyQuiz(accessToken, { grade, semester, subject, unitName = '', unitId = null, topicName = '', preview = false, mode = 'daily', studentId }) {
  return studentQuizRequest(accessToken, { action: 'start', grade, semester, subject, unitName, unitId, topicName, preview, mode, student_id: studentId })
}
export async function submitStudentDailyAnswer(accessToken, { sessionId, questionIndex, answer, studentId }) {
  return studentQuizRequest(accessToken, {
    action: 'submit',
    session_id: sessionId,
    question_index: questionIndex,
    answer,
    student_id: studentId,
  })
}

export async function discardStudentDailyQuizSession(accessToken, { sessionId, studentId }) {
  return studentQuizRequest(accessToken, {
    action: 'discard',
    session_id: sessionId,
    student_id: studentId,
  })
}

// 오답노트는 Supabase student_wrong_notes에 저장해 기기 간에 같은 목록을 봅니다.
async function wrongNotesRequest(accessToken, path, { method = 'GET', body } = {}) {
  config()
  const response = await fetch(path, {
    method,
    headers: {
      apikey: SUPABASE_KEY,
      Authorization: `Bearer ${accessToken}`,
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  })
  const data = await response.json().catch(() => ({}))
  if (!response.ok) {
    const error = new Error(data.error || '오답노트를 동기화하지 못했습니다.')
    error.status = response.status
    throw error
  }
  return data
}

export async function fetchStudentWrongNotes(accessToken, studentId) {
  const data = await wrongNotesRequest(accessToken, `/api/student/wrong-notes?student_id=${encodeURIComponent(studentId)}`)
  return Array.isArray(data.notes) ? data.notes : []
}

export async function saveStudentWrongNotes(accessToken, studentId, notes) {
  return wrongNotesRequest(accessToken, '/api/student/wrong-notes', {
    method: 'POST',
    body: { student_id: studentId, notes },
  })
}

export async function deleteStudentWrongNote(accessToken, studentId, noteKey) {
  return wrongNotesRequest(accessToken, '/api/student/wrong-notes', {
    method: 'DELETE',
    body: { student_id: studentId, note_key: noteKey },
  })
}

// 문제 신고: 풀이 중 이상한 문제를 찾으면 서버(question_reports)가 문제 원문과 함께 접수합니다.
// 접수만 하고 화면 흐름은 그대로 이어집니다.
export async function submitQuestionReport(accessToken, { questionId, reason, studentId }) {
  config()
  const response = await fetch('/api/question-reports', {
    method: 'POST',
    headers: {
      apikey: SUPABASE_KEY,
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ question_id: questionId, reason, student_id: studentId || null }),
  })
  const data = await response.json().catch(() => ({}))
  if (!response.ok) {
    const error = new Error(data.error || '문제 신고를 보내지 못했습니다.')
    error.status = response.status
    throw error
  }
  return data
}

// 회원탈퇴: 서버가 보호자 이메일/아이디와 확인 문구를 다시 검증한 뒤 계정을 삭제합니다.
// 회원 접속 현황: 로그인한 앱이 1분에 한 번 조용히 알려 줍니다.
// 서버가 60초 안의 중복 알림을 걸러 내므로 DB 쓰기는 1분에 한 번입니다.
// 실패해도 학습에는 아무 영향이 없도록 결과를 쓰지 않습니다.
export async function pingMemberAccess(accessToken) {
  if (!accessToken) return
  try {
    await fetch('/api/presence', {
      method: 'POST',
      headers: { Authorization: `Bearer ${accessToken}` },
      keepalive: true,
    })
  } catch { /* 네트워크 오류는 무시 */ }
}

export async function withdrawAccount(accessToken, { identifier, confirmPhrase }) {
  config()
  const response = await fetch('/api/account/withdraw', {
    method: 'POST',
    headers: {
      apikey: SUPABASE_KEY,
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ identifier, confirm_phrase: confirmPhrase }),
  })
  const data = await response.json().catch(() => ({}))
  if (!response.ok) {
    const error = new Error(data.error || '회원탈퇴를 처리하지 못했습니다.')
    error.status = response.status
    throw error
  }
  return data
}

 
// Supabase에 저장된 한자 사전(공개 읽기 전용)을 불러옵니다.
export async function fetchHanjaDictionary() {
  const rows = await rest('hanja_dictionary', {
    select: 'character,meaning,reading,level,words,stroke_count,sort_order',
    order: 'sort_order.asc',
  })
  return rows.map((row) => ({
    c: row.character,
    hun: row.meaning,
    eum: row.reading,
    level: row.level,
    words: row.words || [],
    stroke_count: row.stroke_count,
  }))
}

export async function fetchHanjaStrokeData(character) {
  const rows = await rest('hanja_dictionary', {
    select: 'stroke_count,stroke_paths',
    character: `eq.${character}`,
    limit: 1,
  })
  return rows[0] || null
}


// ── 공지사항 ─────────────────────────────────────────────
// 공개 공지는 Worker(/api/notices), 어드민은 관리자 토큰을 붙여 /api/admin/notices로 주고받습니다.
async function noticeRequest(path, { method = 'GET', accessToken = '', body } = {}) {
  config()
  const response = await fetch(path, {
    method,
    cache: 'no-store',
    headers: {
      apikey: SUPABASE_KEY,
      ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  })
  const data = await response.json().catch(() => ({}))
  if (!response.ok) {
    const error = new Error(data.error || '공지사항 요청을 처리하지 못했습니다.')
    error.status = response.status
    throw error
  }
  return data
}

// 학습 앱에서 보여 줄 공개 공지 목록(상단 고정 → 최신순).
export async function fetchNotices() {
  const data = await noticeRequest('/api/notices')
  return Array.isArray(data.notices) ? data.notices : []
}

// 어드민: 비공개 공지를 포함한 전체 목록.
export async function fetchAdminNotices(accessToken) {
  const data = await noticeRequest('/api/admin/notices', { accessToken })
  return Array.isArray(data.notices) ? data.notices : []
}

export async function createAdminNotice(accessToken, { title, content, is_pinned = false, is_published = true }) {
  const data = await noticeRequest('/api/admin/notices', { method: 'POST', accessToken, body: { title, content, is_pinned, is_published } })
  return data.notice || null
}

export async function updateAdminNotice(accessToken, id, patch) {
  const data = await noticeRequest(`/api/admin/notices/${encodeURIComponent(id)}`, { method: 'PATCH', accessToken, body: patch })
  return data.notice || null
}

export async function deleteAdminNotice(accessToken, id) {
  return noticeRequest(`/api/admin/notices/${encodeURIComponent(id)}`, { method: 'DELETE', accessToken })
}

// 학년별 하루 콘텐츠(속담/영어명언)를 Supabase에서 불러옵니다.
export async function fetchDailyWisdom(category, grade) {
  const rows = await rest('daily_wisdom', {
    select: 'id,category,title,content,meaning,attribution,display_order,audio_url',
    category: `eq.${category}`,
    grade_min: `lte.${grade}`,
    grade_max: `gte.${grade}`,
    is_active: 'eq.true',
    order: 'display_order.asc',
    limit: 500,
  })
  return rows
}
