import type { Provider } from '../shared/types'

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant'
  content: string
}

export interface ChatOptions {
  temperature?: number
  maxTokens?: number
  jsonMode?: boolean
  timeoutMs?: number
  signal?: AbortSignal
}

/**
 * 可插拔 AI 适配器：统一走 OpenAI 兼容的 /chat/completions 接口。
 * DeepSeek / OpenAI / Moonshot / 通义 / Ollama 都兼容这个格式。
 */
export async function chat(
  provider: Provider,
  messages: ChatMessage[],
  options: ChatOptions = {}
): Promise<string> {
  if (!provider.baseURL) throw new Error(`[${provider.name}] baseURL 未配置`)
  if (!provider.apiKey && provider.preset !== 'ollama') {
    throw new Error(`[${provider.name}] API Key 未配置`)
  }

  const base = provider.baseURL.replace(/\/+$/, '')
  const url = base.endsWith('/chat/completions') ? base : `${base}/chat/completions`

  const body: Record<string, unknown> = {
    model: provider.model,
    messages,
    temperature: options.temperature ?? 0.7,
    stream: false
  }
  if (options.maxTokens) body['max_tokens'] = options.maxTokens
  if (options.jsonMode) body['response_format'] = { type: 'json_object' }

  const headers: Record<string, string> = {
    'Content-Type': 'application/json'
  }
  if (provider.apiKey) headers['Authorization'] = `Bearer ${provider.apiKey}`

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 120000)
  const onAbort = () => controller.abort()
  // 外部终止信号（用户点停止按钮）联动到 fetch
  if (options.signal) {
    if (options.signal.aborted) controller.abort()
    else options.signal.addEventListener('abort', onAbort, { once: true })
  }

  try {
    const res = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: controller.signal
    })

    const text = await res.text()
    if (!res.ok) {
      let detail = text
      try {
        const j = JSON.parse(text)
        detail = j?.error?.message ?? j?.message ?? text
      } catch {
        /* 原样返回 */
      }
      throw new Error(`[${provider.name}] HTTP ${res.status}: ${detail}`)
    }

    const json = JSON.parse(text)
    const content = json?.choices?.[0]?.message?.content
    if (typeof content !== 'string') {
      throw new Error(`[${provider.name}] 响应格式异常：${text.slice(0, 300)}`)
    }
    return content
  } finally {
    clearTimeout(timer)
    options.signal?.removeEventListener('abort', onAbort)
  }
}

/**
 * 流式调用 OpenAI 兼容的 /chat/completions 接口（SSE）。
 * 若服务端不支持流式或直接返回普通 JSON，则自动降级为一次性结果。
 */
export async function chatStream(
  provider: Provider,
  messages: ChatMessage[],
  options: ChatOptions = {},
  onChunk?: (accumulated: string) => void
): Promise<string> {
  if (!provider.baseURL) throw new Error(`[${provider.name}] baseURL 未配置`)
  if (!provider.apiKey && provider.preset !== 'ollama') {
    throw new Error(`[${provider.name}] API Key 未配置`)
  }

  const base = provider.baseURL.replace(/\/+$/, '')
  const url = base.endsWith('/chat/completions') ? base : `${base}/chat/completions`

  const body: Record<string, unknown> = {
    model: provider.model,
    messages,
    temperature: options.temperature ?? 0.7,
    stream: true
  }
  if (options.maxTokens) body['max_tokens'] = options.maxTokens

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'text/event-stream'
  }
  if (provider.apiKey) headers['Authorization'] = `Bearer ${provider.apiKey}`

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 120000)
  const onAbort = () => controller.abort()
  if (options.signal) {
    if (options.signal.aborted) controller.abort()
    else options.signal.addEventListener('abort', onAbort, { once: true })
  }

  let fallback = false
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: controller.signal
    })

    if (!res.ok) {
      const text = await res.text()
      let detail = text
      try {
        const j = JSON.parse(text)
        detail = j?.error?.message ?? j?.message ?? text
      } catch {
        /* 原样返回 */
      }
      if (/stream|unsupported|400/i.test(`${res.status} ${detail}`)) {
        fallback = true
      } else {
        throw new Error(`[${provider.name}] HTTP ${res.status}: ${detail}`)
      }
    } else {
      const contentType = res.headers.get('content-type') || ''
      if (contentType.includes('application/json') || !res.body) {
        const text = await res.text()
        const json = JSON.parse(text)
        const content = json?.choices?.[0]?.message?.content
        if (typeof content !== 'string') {
          throw new Error(`[${provider.name}] 响应格式异常：${text.slice(0, 300)}`)
        }
        onChunk?.(content)
        return content
      }

      const reader = res.body.getReader()
      const decoder = new TextDecoder()
      let buffer = ''
      let full = ''

      const handleLines = (chunk: string) => {
        buffer += chunk
        const lines = buffer.split(/\r?\n/)
        buffer = lines.pop() ?? ''
        for (const line of lines) {
          const trimmed = line.trim()
          if (!trimmed.startsWith('data:')) continue
          const data = trimmed.slice(5).trim()
          if (!data || data === '[DONE]') continue
          try {
            const j = JSON.parse(data)
            const delta = j?.choices?.[0]?.delta?.content
            if (typeof delta === 'string' && delta) {
              full += delta
              onChunk?.(full)
            }
          } catch {
            /* 忽略不完整或非 JSON 的 SSE 注释行 */
          }
        }
      }

      while (true) {
        const { value, done } = await reader.read()
        if (done) break
        handleLines(decoder.decode(value, { stream: true }))
      }
      handleLines(decoder.decode() + '\n')
      return full
    }
  } finally {
    clearTimeout(timer)
    options.signal?.removeEventListener('abort', onAbort)
  }

  if (fallback) {
    const content = await chat(provider, messages, options)
    onChunk?.(content)
    return content
  }
  return ''
}

/** 让模型输出 JSON，并做容错解析（去掉 ```json 包裹） */
export async function chatJSON<T>(
  provider: Provider,
  messages: ChatMessage[],
  options: ChatOptions = {}
): Promise<T> {
  let raw: string
  try {
    raw = await chat(provider, messages, { ...options, jsonMode: true })
  } catch (e) {
    // 部分模型（如 Ollama 旧版）不支持 json_object，降级为普通模式重试
    const msg = e instanceof Error ? e.message : String(e)
    if (/response_format|json_object|unsupported|400/i.test(msg)) {
      raw = await chat(provider, messages, { ...options, jsonMode: false })
    } else {
      throw e
    }
  }
  return parseJSON<T>(raw)
}

export function parseJSON<T>(raw: string): T {
  let s = raw.trim()
  const fence = s.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i)
  if (fence) s = fence[1]!.trim()
  const first = s.indexOf('{')
  const arrFirst = s.indexOf('[')
  const start = first === -1 ? arrFirst : arrFirst === -1 ? first : Math.min(first, arrFirst)
  if (start > 0) s = s.slice(start)
  const lastBrace = s.lastIndexOf('}')
  const lastBracket = s.lastIndexOf(']')
  const end = Math.max(lastBrace, lastBracket)
  if (end !== -1 && end < s.length - 1) s = s.slice(0, end + 1)
  try {
    return JSON.parse(s) as T
  } catch {
    throw new Error(`模型未返回合法 JSON：${raw.slice(0, 400)}`)
  }
}

/** 判断是否为主动终止（而非普通错误） */
export function isAbortError(e: unknown, signal?: AbortSignal): boolean {
  if (signal?.aborted) return true
  const msg = e instanceof Error ? e.message : String(e)
  return /abort|取消|终止/i.test(msg) && e instanceof Error && e.name === 'AbortError'
}

/** 探测 API 是否可用 */
export async function testProvider(provider: Provider): Promise<{ ok: boolean; message: string }> {
  try {
    const reply = await chat(
      provider,
      [{ role: 'user', content: '只回复两个字：可用' }],
      { temperature: 0, maxTokens: 16, timeoutMs: 15000 }
    )
    return { ok: true, message: reply.trim().slice(0, 60) }
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    const friendly = /abort|timeout/i.test(msg)
      ? '连接超时（15秒），请检查网络、代理或 Base URL'
      : msg
    return { ok: false, message: friendly }
  }
}
