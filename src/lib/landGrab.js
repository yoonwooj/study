// 🗺️ 지식 땅따먹기 API 클라이언트 (Worker /api/land-grab)
const SUPABASE_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY

export const LG_ROWS = ['A', 'B', 'C', 'D', 'E']
export const LG_COLS = [1, 2, 3, 4, 5]
export const LG_SUBJECTS = {
  kor: { label: '국어', ico: '📖' },
  math: { label: '수학', ico: '🔢' },
  sang: { label: '상식', ico: '💡' },
  hanja: { label: '한자', hanja: true },
}

export function lgCoord(row, col) {
  return `${LG_ROWS[row] || '?'}${Number(col) + 1}`
}

export function lgWeekLabel(weekStart, weekEnd) {
  const parse = (text) => {
    const [, month, day] = String(text || '').split('-')
    return `${Number(month)}월 ${Number(day)}일`
  }
  if (!weekStart || !weekEnd) return ''
  return `${parse(weekStart)} ~ ${parse(weekEnd)}`
}

export function lgResultSeenKey(userId, studentId) {
  return `step20:landgrab:result-seen:v1:${userId || ''}:${studentId || ''}`
}

export function lgTutorialSeenKey(userId, studentId) {
  return `step20:landgrab:tutorial-seen:v1:${userId || ''}:${studentId || ''}`
}

async function landGrabRequest(accessToken, body) {
  const response = await fetch('/api/land-grab', {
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
    const error = new Error(data.error || '지식 땅따먹기 요청을 처리하지 못했습니다.')
    error.status = response.status
    error.data = data
    throw error
  }
  return data
}

export function fetchLandGrabState(accessToken, studentId) {
  return landGrabRequest(accessToken, { action: 'state', student_id: studentId })
}

export function askLandGrabQuestion(accessToken, { studentId, row, col }) {
  return landGrabRequest(accessToken, { action: 'ask', student_id: studentId, row, col })
}

export function answerLandGrabQuestion(accessToken, { studentId, attemptId, answerIndex }) {
  return landGrabRequest(accessToken, {
    action: 'answer', student_id: studentId, attempt_id: attemptId, answer_index: answerIndex,
  })
}

// 테스트 계정(test0101~test0602) 전용: test_reset · test_demo_result · test_fill_board
export function runLandGrabTest(accessToken, studentId, action) {
  return landGrabRequest(accessToken, { action, student_id: studentId })
}
