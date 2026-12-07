import { parse, type Node, type HTMLElement } from 'node-html-parser'

const DROP_TAGS = new Set([
  'script',
  'iframe',
  'frame',
  'frameset',
  'object',
  'embed',
  'applet',
  'meta',
  'link',
  'style',
  'base',
  'form',
  'input',
  'button',
  'textarea',
  'select',
  'option',
  'svg',
  'math',
  'video',
  'audio',
  'source',
  'track',
  'canvas',
  'noscript',
  'template',
  'head',
  'html',
  'body',
])

const ALLOWED_TAGS = new Set([
  'p',
  'br',
  'hr',
  'strong',
  'b',
  'em',
  'i',
  'u',
  's',
  'del',
  'sub',
  'sup',
  'h1',
  'h2',
  'h3',
  'h4',
  'ul',
  'ol',
  'li',
  'blockquote',
  'pre',
  'code',
  'table',
  'thead',
  'tbody',
  'tfoot',
  'tr',
  'th',
  'td',
  'colgroup',
  'col',
  'span',
  'div',
  'img',
])

const VOID_TAGS = new Set(['br', 'hr', 'img', 'col'])

const FORBIDDEN_ATTRS = new Set([
  'srcdoc',
  'formaction',
  'href',
  'xlink:href',
  'data',
  'action',
])

const SAFE_DATA_IMAGE_RE = /^data:image\/(?:png|jpe?g|gif|webp);base64,[a-z0-9+/=\s]+$/i
const SAFE_CLASS_RE = /^[a-zA-Z0-9_\-\s]+$/
const SAFE_INT_RE = /^\d{1,3}$/
const SAFE_DIM_RE = /^\d+(?:px|%|mm|cm|pt|em|rem)?$/i
const SAFE_ALIGN_RE = /^(?:left|center|right|justify)$/i
const DANGEROUS_CSS_RE =
  /url\s*\(|expression\s*\(|javascript:|vbscript:|@import|behavior\s*:|-moz-binding|^\s*content\s*:/i

function escText(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
}

function escAttr(s: string): string {
  return escText(s).replace(/"/g, '&quot;').replace(/'/g, '&#39;')
}

export function sanitizeInlineStyle(css: string): string {
  if (!css) return ''
  const parts = css.split(';')
  const kept: string[] = []
  for (const rawDecl of parts) {
    const decl = rawDecl.trim()
    if (!decl) continue
    if (DANGEROUS_CSS_RE.test(decl)) continue
    const colonIdx = decl.indexOf(':')
    if (colonIdx <= 0) continue
    const prop = decl.slice(0, colonIdx).trim().toLowerCase()
    const val = decl.slice(colonIdx + 1).trim()
    if (!/^[a-z-]+$/.test(prop) || !val || DANGEROUS_CSS_RE.test(val)) continue
    if (/[<>]/.test(val)) continue
    kept.push(`${prop}: ${val}`)
  }
  return kept.join('; ')
}

function serializeAttributes(tag: string, attrs: Record<string, string>): string | null {
  const entries: [string, string][] = []

  if (tag === 'img') {
    const rawSrc = (attrs.src ?? '').trim()
    if (!SAFE_DATA_IMAGE_RE.test(rawSrc)) {
      return null
    }
    entries.push(['src', rawSrc.replace(/\s+/g, '')])
  }

  for (const [rawKey, rawVal] of Object.entries(attrs)) {
    const key = rawKey.toLowerCase()
    if (key.startsWith('on') || FORBIDDEN_ATTRS.has(key)) continue
    if (key === 'src') continue

    if (tag === 'img') {
      if (key === 'alt') {
        entries.push(['alt', rawVal])
      } else if ((key === 'width' || key === 'height') && SAFE_DIM_RE.test(rawVal.trim())) {
        entries.push([key, rawVal.trim()])
      } else if (key === 'style') {
        const clean = sanitizeInlineStyle(rawVal)
        if (clean) entries.push(['style', clean])
      }
      continue
    }

    if ((key === 'colspan' || key === 'rowspan' || key === 'span') && (tag === 'th' || tag === 'td' || tag === 'col')) {
      if (SAFE_INT_RE.test(rawVal.trim()) && Number(rawVal.trim()) > 0) {
        entries.push([key, rawVal.trim()])
      }
    } else if (key === 'style') {
      const clean = sanitizeInlineStyle(rawVal)
      if (clean) entries.push(['style', clean])
    } else if (key === 'class' && SAFE_CLASS_RE.test(rawVal)) {
      entries.push(['class', rawVal.trim()])
    } else if ((key === 'width' || key === 'height') && (tag === 'table' || tag === 'td' || tag === 'th' || tag === 'col')) {
      if (SAFE_DIM_RE.test(rawVal.trim())) entries.push([key, rawVal.trim()])
    } else if (key === 'align' && SAFE_ALIGN_RE.test(rawVal.trim())) {
      entries.push(['align', rawVal.trim().toLowerCase()])
    }
  }

  return entries.map(([k, v]) => ` ${k}="${escAttr(v)}"`).join('')
}

function serializeNode(node: Node): string {
  if (node.nodeType === 3) {
    return escText(node.text)
  }
  if (node.nodeType !== 1) {
    return ''
  }

  const el = node as HTMLElement
  const tag = el.tagName ? el.tagName.toLowerCase() : ''

  if (!tag) {
    return el.childNodes.map(serializeNode).join('')
  }

  if (DROP_TAGS.has(tag)) {
    return ''
  }

  const inner = el.childNodes.map(serializeNode).join('')
  if (!ALLOWED_TAGS.has(tag)) {
    return inner
  }

  const attrsStr = serializeAttributes(tag, el.attributes)
  if (attrsStr === null) {
    return ''
  }

  if (VOID_TAGS.has(tag)) {
    return `<${tag}${attrsStr} />`
  }

  return `<${tag}${attrsStr}>${inner}</${tag}>`
}

/**
 * Sanitiza HTML rico vindo do editor TipTap antes de renderizar em Puppeteer.
 * Remove scripts, iframes, SVG, event handlers inline e URIs externas/file://.
 */
export function sanitizeLaudoHtml(rawHtml: string): string {
  if (!rawHtml) return ''
  const root = parse(rawHtml, { comment: false })
  return root.childNodes.map(serializeNode).join('')
}
