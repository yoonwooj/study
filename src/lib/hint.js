// 주관식 입력칸에 보여 줄 초성 힌트.
// worker/question-rules.js 의 chosungHint() 와 같은 규칙이어야 합니다(서버가 내려주는 h 값과 동일).

const CHOSUNG = ['ㄱ', 'ㄲ', 'ㄴ', 'ㄷ', 'ㄸ', 'ㄹ', 'ㅁ', 'ㅂ', 'ㅃ', 'ㅅ', 'ㅆ', 'ㅇ', 'ㅈ', 'ㅉ', 'ㅊ', 'ㅋ', 'ㅌ', 'ㅍ', 'ㅎ']
const SYLLABLE = /^[가-힣]$/

/**
 * 정답의 초성 힌트 문자열. 예: '나침반' → 'ㄴㅊㅂ', '문화 존중' → 'ㅁㅎ ㅈㅈ'
 * 숫자·영문·기호가 섞여 있으면 정답이 그대로 드러날 수 있으므로 빈 문자열(힌트 없음)을 돌려준다.
 */
export const chosungOf = (value) => {
  const text = String(value ?? '').normalize('NFC').trim()
  if (!text) return ''
  let out = ''
  let syllables = 0
  for (const ch of text) {
    if (ch === ' ') { out += ' '; continue }
    if (!SYLLABLE.test(ch)) return ''
    out += CHOSUNG[(ch.charCodeAt(0) - 0xac00) / 588 | 0]
    syllables += 1
  }
  // ㅏ·ㄱ 같은 낱자 정답은 초성이 곧 정답이므로 힌트를 주지 않는다.
  return syllables ? out : ''
}

/** 힌트 문자열의 글자 수(공백 제외) — 본문 빈칸 길이와 같은 값입니다. */
export const hintLength = (hint) => String(hint ?? '').replace(/\s/g, '').length

// ── 주관식 본문 빈칸(밑줄) 자동 보정 ───────────────────────────────
// worker/question-rules.js 의 blankLengthOf()·normalizeShortBlank() 와 반드시 같은 규칙이어야 합니다.
// 서버가 밑줄을 맞춰 내려주지만, 브라우저에 남아 있는 예전 응답·오답노트도 한 번 더 맞춥니다.
const BLANK_RUN = /_+/g
const BLANK_FULLWIDTH = /＿/g
const BLANK_MAX_LENGTH = 20
const BLANK_SHARED_HINT = /공통/
const BLANK_TAIL_BEFORE = /[?？.!。]\s*$/

/** 정답에서 공백·문장부호를 뺀 글자 수 = 빈칸에 쓸 글자 수. */
export const blankLengthOf = (value) => String(value ?? '')
  .replace(/[\s.,!?·・、"'’‘(){}\[\]<>~\-–—]/g, '').length

/** 문제 본문의 밑줄을 정답 글자 수(count)에 맞춘다. */
export const normalizeBlank = (text, count) => {
  // 전각 밑줄(＿)도 같은 빈칸으로 보고 반각(_)으로 맞춥니다.
  const source = String(text ?? '').replace(BLANK_FULLWIDTH, '_')
  const target = Number(count) || 0
  if (!source || target < 1 || target > BLANK_MAX_LENGTH) return source
  const runs = [...source.matchAll(new RegExp(BLANK_RUN.source, 'g'))]
  if (!runs.length) return source
  // 문장 끝 '? ____' 처럼 남은 빈칸은 바로 아래 정답 입력칸이 그 자리를 맡으므로 지웁니다.
  let body = source
  const last = runs[runs.length - 1]
  const tail = body.slice(last.index + last[0].length)
  if (!tail.trim() && BLANK_TAIL_BEFORE.test(body.slice(0, last.index))) {
    body = body.slice(0, last.index).replace(/\s+$/, '')
  }
  const rest = [...body.matchAll(new RegExp(BLANK_RUN.source, 'g'))]
  if (!rest.length) return body
  if (rest.length > 1 && !BLANK_SHARED_HINT.test(source)) return body
  return body.replace(new RegExp(BLANK_RUN.source, 'g'), '_'.repeat(target))
}

/** 주관식 입력칸 placeholder. 초성만 보여 주고, 힌트를 줄 수 없으면 기본 문구. */
export const answerPlaceholder = (hint) => {
  const text = String(hint ?? '').trim()
  if (!text) return '정답을 입력하세요'
  return text
}
