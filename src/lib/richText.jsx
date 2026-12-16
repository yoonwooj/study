import { createElement } from 'react'

// ── 문제 본문의 밑줄(<u>) 렌더링 ────────────────────────────────────────
// 문제 본문(question)에는 지문 속 어구를 가리키는 <u>...</u> 표시가 들어올 수 있습니다.
// 화면은 지금까지 이 문자열을 글자 그대로 그려서 태그가 그대로 보이거나(혹은 아무 표시도 없이)
// "밑줄 친 'OO'"이라는 발문만 있고 실제 밑줄이 없는 문제가 되어 있었습니다.
//
// 여기서는 허용 태그(u, b, strong, i, em, br)만 실제 요소로 바꾸고 나머지 글자는 전부
// 문자열 그대로 돌려줍니다. React가 문자열을 알아서 escape 하므로 dangerouslySetInnerHTML 없이도
// 안전합니다(허용 목록 밖의 <script> 같은 문자열은 화면에 글자로만 보입니다).
const TAG_RE = /<(\/?)(u|b|strong|i|em|br)\s*\/?>/gi
const ELEMENT_OF = { u: 'u', b: 'strong', strong: 'strong', i: 'em', em: 'em' }

// ── 주관식 빈칸(밑줄)을 글자 수만큼 눈에 보이게 그리기 ─────────────────
// 밑줄 문자(_)를 그대로 그리면 폰트에서 앞뒤 밑줄이 이어져 '__'(2자)도 '____'(4자)도
// 똑같이 ‘긴 줄 하나’로 보입니다. 그래서 아이가 몇 글자를 써야 하는지 셀 수 없었습니다
// (2026-12-16 “정답은 두 글자인데 밑줄은 하나” 신고의 원인).
// 빈칸 한 글자를 span 한 칸으로 그려 칸마다 틈이 보이게 하고, 화면 낭독기에는
// 빈칸 글자 수만 알려 줍니다.
const BLANK_RUN_RE = /(_+)/
function renderText(chunk, keyPrefix) {
  if (!chunk.includes('_')) return chunk
  return chunk.split(BLANK_RUN_RE).map((part, index) => {
    if (!part) return null
    if (!/^_+$/.test(part)) return part
    return createElement(
      'span',
      {
        key: `${keyPrefix}-blank-${index}`,
        className: 'qblank',
        role: 'img',
        'aria-label': `빈칸 ${part.length}글자`,
      },
      Array.from(part, (_, i) => createElement('i', { key: `b-${i}`, 'aria-hidden': 'true' })),
    )
  })
}

function toReact(nodes, path = 'rt') {
  return nodes.map((node, index) => {
    if (typeof node === 'string') return renderText(node, `${path}-${index}`)
    const tag = ELEMENT_OF[node.tag] || node.tag
    return createElement(
      tag,
      { key: `${path}-${index}-${node.key}`, className: tag === 'u' ? 'q-underline' : undefined },
      toReact(node.children, `${path}-${index}`),
    )
  })
}

/** 문제 본문·보기·해설 문자열을 밑줄이 살아 있는 React 조각으로 바꿉니다. */
export function richText(input) {
  const text = String(input ?? '')
  // 태그가 없어도 빈칸(_)은 한 글자씩 칸으로 그려야 하므로 그냥 돌려주지 않습니다.
  if (!text.includes('<')) return text.includes('_') ? renderText(text, 'rt') : text
  const root = []
  const stack = [{ tag: null, children: root }]
  const pushText = (chunk) => { if (chunk) stack[stack.length - 1].children.push(chunk) }
  let last = 0
  let match
  TAG_RE.lastIndex = 0
  while ((match = TAG_RE.exec(text)) !== null) {
    pushText(text.slice(last, match.index))
    last = match.index + match[0].length
    const closing = match[1] === '/'
    const tag = match[2].toLowerCase()
    if (tag === 'br') {
      stack[stack.length - 1].children.push({ tag: 'br', children: [], key: match.index })
      continue
    }
    if (!closing) {
      const node = { tag, children: [], key: match.index }
      stack[stack.length - 1].children.push(node)
      stack.push(node)
      continue
    }
    // 닫는 태그: 스택에서 같은 태그를 찾아 그 지점까지만 닫습니다(짝이 없으면 무시).
    let i = stack.length - 1
    while (i > 0 && stack[i].tag !== tag) i -= 1
    if (i > 0) stack.length = i
  }
  pushText(text.slice(last))
  return toReact(root)
}

/** 태그를 뺀 순수 글자(검색·비교용). */
export function plainText(input) {
  return String(input ?? '').replace(/<\/?(?:u|b|strong|i|em|br)\s*\/?>/gi, '')
}

export default richText
