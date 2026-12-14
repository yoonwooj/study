// 문제에 붙은 시각자료(SVG·그림)를 안전하게 화면에 그리기 위한 도구.
// 서버(worker/question-rules.js)가 저장 전에 한 번 거르고, 화면에서도 한 번 더 거릅니다.
// SVG는 문자열로 들어오므로 script·이벤트 속성·외부 링크를 반드시 제거합니다.

const ALLOWED_TAGS = new Set([
  'svg', 'g', 'path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon',
  'text', 'tspan', 'defs', 'linearGradient', 'radialGradient', 'stop', 'marker',
  'pattern', 'clipPath', 'title', 'desc',
])

const ALLOWED_ATTRS = new Set([
  'viewBox', 'width', 'height', 'xmlns', 'role', 'aria-label', 'aria-hidden',
  'fill', 'fill-opacity', 'fill-rule', 'stroke', 'stroke-width', 'stroke-dasharray',
  'stroke-linecap', 'stroke-linejoin', 'stroke-opacity', 'opacity', 'd', 'points',
  'x', 'y', 'x1', 'y1', 'x2', 'y2', 'cx', 'cy', 'r', 'rx', 'ry',
  'dx', 'dy', 'transform', 'font-size', 'font-family', 'font-weight', 'text-anchor',
  'dominant-baseline', 'letter-spacing', 'id', 'offset', 'stop-color', 'stop-opacity',
  'gradientUnits', 'gradientTransform', 'markerWidth', 'markerHeight', 'refX', 'refY',
  'orient', 'patternUnits', 'clip-path', 'class', 'style',
])

export function sanitizeSvg(markup) {
  const source = String(markup ?? '').trim()
  if (!source || source.length > 20000) return ''
  if (!/^<svg[\s>]/i.test(source)) return ''
  if (/<\s*(script|foreignObject|iframe|object|embed|image|use|a)\b/i.test(source)) return ''
  if (/\son[a-z]+\s*=/i.test(source)) return ''
  if (/javascript:/i.test(source)) return ''
  const cleaned = source.replace(/<([a-zA-Z][\w:-]*)((?:\s+[^<>]*?)?)(\/?)>/g, (match, tag, attrs, selfClose) => {
    if (!ALLOWED_TAGS.has(tag)) return ''
    const kept = []
    const pattern = /([a-zA-Z_:][\w:.-]*)\s*=\s*("([^"]*)"|'([^']*)')/g
    let found
    while ((found = pattern.exec(attrs || '')) !== null) {
      const name = found[1]
      const value = found[3] ?? found[4] ?? ''
      if (!ALLOWED_ATTRS.has(name)) continue
      if (/javascript:|data:text\/html/i.test(value)) continue
      if (name === 'style' && /expression|url\(\s*['"]?https?:/i.test(value)) continue
      kept.push(`${name}="${value.replace(/"/g, '&quot;')}"`)
    }
    return `<${tag}${kept.length ? ' ' + kept.join(' ') : ''}${selfClose ? ' /' : ''}>`
  })
  if (!/<\/svg>\s*$/i.test(cleaned)) return ''
  return cleaned
}

// 문제 객체에서 그릴 시각자료를 고릅니다. 그림 파일이 있으면 그림, 없으면 SVG를 씁니다.
export function visualOf(q) {
  if (!q) return null
  if (q.image_url) return { kind: 'image', url: q.image_url, alt: q.image_alt || '문제 그림' }
  const svg = sanitizeSvg(q.svg_markup)
  if (svg) return { kind: 'svg', svg, alt: q.image_alt || '문제 그림' }
  return null
}
