/**
 * 轻量级零依赖安全 Markdown 渲染器：
 * - 先做完整 HTML 转义，防止 XSS
 * - 链接仅允许 http: / https: 协议
 * - 代码块使用占位符保护，并带语言角标与一键复制按钮（通过事件委托处理）
 */

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function safeHref(raw: string): string | null {
  try {
    const url = new URL(raw.trim())
    if (url.protocol === 'http:' || url.protocol === 'https:') return url.href
    return null
  } catch {
    return null
  }
}

export function renderMarkdown(source: string): string {
  if (!source) return ''
  // 去掉潜在的占位符冲突字符并统一换行
  const normalized = source.replace(/\u0000/g, '').replace(/\r\n?/g, '\n')
  const blocks: string[] = []
  const stash = (html: string): string => {
    const idx = blocks.length
    blocks.push(html)
    return `\u0000BLOCK_${idx}\u0000`
  }

  // 1. 先提取围栏代码块，避免内部语法被二次解析
  let text = normalized.replace(/```([a-zA-Z0-9_+#.-]*)\n?([\s\S]*?)```/g, (_m, lang: string, code: string) => {
    const cleanLang = escapeHtml((lang || 'text').trim())
    const cleanCode = escapeHtml(code.replace(/\n$/, ''))
    return stash(
      `<div class="md-code-wrap"><div class="md-code-head"><span>${cleanLang}</span><button type="button" class="md-copy-btn" data-copy-code="1">复制</button></div><pre><code>${cleanCode}</code></pre></div>`
    )
  })

  // 2. 转义其余正文
  text = escapeHtml(text)

  const renderInline = (line: string): string => {
    const inlines: string[] = []
    const stashInline = (html: string): string => {
      const idx = inlines.length
      inlines.push(html)
      return `\u0000INL_${idx}\u0000`
    }

    // 行内代码
    let s = line.replace(/`([^`\n]+)`/g, (_m, c: string) => stashInline(`<code class="md-inline-code">${c}</code>`))

    // 链接 [text](url) — 注意 URL 已经被 escapeHtml，这里只解回 &amp; 校验协议
    s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (m, label: string, rawUrl: string) => {
      const unescaped = rawUrl.replace(/&amp;/g, '&')
      const href = safeHref(unescaped)
      if (!href) return m
      return stashInline(`<a href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer">${label}</a>`)
    })

    // 粗体 / 斜体 / 删除线
    s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    s = s.replace(/__([^_]+)__/g, '<strong>$1</strong>')
    s = s.replace(/~~([^~]+)~~/g, '<del>$1</del>')
    s = s.replace(/(^|[^\*])\*([^*\n]+)\*/g, '$1<em>$2</em>')

    return s.replace(/\u0000INL_(\d+)\u0000/g, (_m, i: string) => inlines[Number(i)] ?? '')
  }

  // 3. 逐行块级解析
  const lines = text.split('\n')
  const out: string[] = []
  let i = 0

  const isTableSep = (line: string): boolean => /^\s*\|?(?:\s*:?-+:?\s*\|)+\s*:?-+:?\s*\|?\s*$/.test(line)
  const splitRow = (line: string): string[] =>
    line.trim().replace(/^\||\|$/g, '').split('|').map((cell) => cell.trim())

  while (i < lines.length) {
    const line = lines[i]!
    const trimmed = line.trim()

    if (!trimmed) {
      i++
      continue
    }

    // 已提取的代码块占位符
    const blkMatch = trimmed.match(/^\u0000BLOCK_(\d+)\u0000$/)
    if (blkMatch) {
      out.push(blocks[Number(blkMatch[1])] ?? '')
      i++
      continue
    }

    // 分隔线
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      out.push('<hr class="md-hr" />')
      i++
      continue
    }

    // 标题
    const hMatch = trimmed.match(/^(#{1,4})\s+(.*)$/)
    if (hMatch) {
      const level = Math.min(hMatch[1]!.length + 1, 5)
      out.push(`<h${level} class="md-h">${renderInline(hMatch[2]!)}</h${level}>`)
      i++
      continue
    }

    // 引用块
    if (/^&gt;\s?/.test(trimmed)) {
      const quoteLines: string[] = []
      while (i < lines.length && /^&gt;\s?/.test(lines[i]!.trim())) {
        quoteLines.push(lines[i]!.trim().replace(/^&gt;\s?/, ''))
        i++
      }
      out.push(`<blockquote class="md-quote">${quoteLines.map(renderInline).join('<br />')}</blockquote>`)
      continue
    }

    // 表格
    if (i + 1 < lines.length && line.includes('|') && isTableSep(lines[i + 1]!)) {
      const headers = splitRow(line)
      i += 2
      const rows: string[][] = []
      while (i < lines.length && lines[i]!.includes('|') && lines[i]!.trim()) {
        rows.push(splitRow(lines[i]!))
        i++
      }
      const thead = `<thead><tr>${headers.map((h) => `<th>${renderInline(h)}</th>`).join('')}</tr></thead>`
      const tbody = rows.length
        ? `<tbody>${rows.map((r) => `<tr>${headers.map((_, ci) => `<td>${renderInline(r[ci] ?? '')}</td>`).join('')}</tr>`).join('')}</tbody>`
        : ''
      out.push(`<div class="md-table-wrap"><table class="md-table">${thead}${tbody}</table></div>`)
      continue
    }

    // 无序列表
    if (/^[-*+]\s+/.test(trimmed)) {
      const items: string[] = []
      while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i]!)) {
        items.push(`<li>${renderInline(lines[i]!.trim().replace(/^[-*+]\s+/, ''))}</li>`)
        i++
      }
      out.push(`<ul class="md-list">${items.join('')}</ul>`)
      continue
    }

    // 有序列表
    if (/^\d+\.\s+/.test(trimmed)) {
      const items: string[] = []
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i]!)) {
        items.push(`<li>${renderInline(lines[i]!.trim().replace(/^\d+\.\s+/, ''))}</li>`)
        i++
      }
      out.push(`<ol class="md-list">${items.join('')}</ol>`)
      continue
    }

    // 普通段落（连续非空非特殊行合并）
    const para: string[] = []
    while (i < lines.length) {
      const cur = lines[i]!
      const ct = cur.trim()
      if (
        !ct ||
        /^\u0000BLOCK_\d+\u0000$/.test(ct) ||
        /^(#{1,4})\s+/.test(ct) ||
        /^(-{3,}|\*{3,}|_{3,})$/.test(ct) ||
        /^&gt;\s?/.test(ct) ||
        /^\s*[-*+]\s+/.test(cur) ||
        /^\s*\d+\.\s+/.test(cur) ||
        (i + 1 < lines.length && cur.includes('|') && isTableSep(lines[i + 1]!))
      ) {
        break
      }
      para.push(renderInline(cur))
      i++
    }
    out.push(`<p class="md-p">${para.join('<br />')}</p>`)
  }

  return out.join('').replace(/\u0000BLOCK_(\d+)\u0000/g, (_m, idx: string) => blocks[Number(idx)] ?? '')
}
