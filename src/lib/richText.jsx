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

function toReact(nodes) {
  return nodes.map((node, index) => {
    if (typeof node === 'string') return node
    const tag = ELEMENT_OF[node.tag] || node.tag
    return createElement(
      tag,
      { key: `rt-${index}-${node.key}`, className: tag === 'u' ? 'q-underline' : undefined },
      toReact(node.children),
    )
  })
}

/** 문제 본문·보기·해설 문자열을 밑줄이 살아 있는 React 조각으로 바꿉니다. */
export function richText(input) {
  const text = String(input ?? '')
  if (!text.includes('<')) return text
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
