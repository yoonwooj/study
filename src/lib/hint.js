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

/** 주관식 입력칸 placeholder. 힌트를 줄 수 없으면 기본 문구. */
export const answerPlaceholder = (hint) => {
  const text = String(hint ?? '')
  if (!text) return '정답을 입력하세요'
  return `초성 힌트: ${text} (${hintLength(text)}글자)`
}
