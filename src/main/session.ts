import { existsSync, mkdirSync, readFileSync, writeFileSync, readdirSync, rmSync } from 'fs'
import { join, basename, sep, resolve, relative, isAbsolute } from 'path'
import type { AppConfig, SessionData, SessionMeta, Message, Workflow, SessionState } from '../shared/types'
import { sessionsRoot, memoryRoot, memoryDir } from './config'

const META = 'meta.json'
const MESSAGES = 'messages.json'
const WORKFLOWS = 'workflows.json'
const STATE = 'state.json'

/** 检查目标路径是否严格位于基准目录内，防止同前缀目录绕过与路径穿越 */
export function isSubPath(baseDir: string, targetPath: string): boolean {
  const rel = relative(resolve(baseDir), resolve(targetPath))
  return rel !== '' && rel !== '..' && !rel.startsWith('..' + sep) && !isAbsolute(rel)
}

export function sessionDir(cfg: AppConfig, sessionId: string): string {
  return join(sessionsRoot(cfg), sessionId)
}

export function artifactsDir(cfg: AppConfig, sessionId: string): string {
  return join(sessionDir(cfg, sessionId), 'artifacts')
}

export function sharedDir(cfg: AppConfig, sessionId: string): string {
  return join(sessionDir(cfg, sessionId), 'shared')
}

export function privateDir(cfg: AppConfig, sessionId: string, agentId: string): string {
  return join(sessionDir(cfg, sessionId), 'private', agentId)
}

export function createSession(cfg: AppConfig, title: string): SessionMeta {
  const root = sessionsRoot(cfg)
  mkdirSync(root, { recursive: true })
  const id = makeId('session')
  const dir = sessionDir(cfg, id)
  mkdirSync(dir, { recursive: true })
  mkdirSync(artifactsDir(cfg, id), { recursive: true })
  mkdirSync(sharedDir(cfg, id), { recursive: true })
  mkdirSync(join(dir, 'private'), { recursive: true })

  // 为每个当前 AI 建私有库
  for (const agent of cfg.agents) {
    mkdirSync(privateDir(cfg, id, agent.id), { recursive: true })
  }

  const meta: SessionMeta = { id, title, createdAt: Date.now(), updatedAt: Date.now() }
  writeJson(join(dir, META), meta)
  writeJson(join(dir, MESSAGES), [])
  writeJson(join(dir, WORKFLOWS), [])
  return meta
}

export function deleteSession(cfg: AppConfig, sessionId: string): void {
  const dir = sessionDir(cfg, sessionId)
  // 只允许删除 sessionsRoot 下的直接子目录，防止路径穿越
  const root = sessionsRoot(cfg)
  if (!isSubPath(root, dir) || basename(dir) !== sessionId) {
    throw new Error('非法会话路径')
  }
  if (existsSync(dir)) rmSync(dir, { recursive: true, force: true })
}

export function listSessions(cfg: AppConfig): SessionMeta[] {
  const root = sessionsRoot(cfg)
  if (!existsSync(root)) return []
  const list: SessionMeta[] = []
  for (const name of readdirSync(root)) {
    const metaPath = join(root, name, META)
    if (existsSync(metaPath)) {
      try {
        list.push(JSON.parse(readFileSync(metaPath, 'utf-8')) as SessionMeta)
      } catch {
        /* 跳过损坏的会话 */
      }
    }
  }
  return list.sort((a, b) => b.updatedAt - a.updatedAt)
}

export function loadSession(cfg: AppConfig, sessionId: string): SessionData | null {
  const dir = sessionDir(cfg, sessionId)
  const metaPath = join(dir, META)
  if (!existsSync(metaPath)) return null
  return {
    meta: JSON.parse(readFileSync(metaPath, 'utf-8')) as SessionMeta,
    messages: readJson<Message[]>(join(dir, MESSAGES)),
    workflows: readJson<Workflow[]>(join(dir, WORKFLOWS))
  }
}

export function appendMessage(cfg: AppConfig, sessionId: string, msg: Message): void {
  const dir = sessionDir(cfg, sessionId)
  const list = readJson<Message[]>(join(dir, MESSAGES))
  list.push(msg)
  writeJson(join(dir, MESSAGES), list)
  touchMeta(cfg, sessionId)
}

/** 原地更新一条消息（如决策卡片被回答后标记 resolved） */
export function patchMessage(
  cfg: AppConfig,
  sessionId: string,
  messageId: string,
  patch: Partial<Message>
): void {
  const p = join(sessionDir(cfg, sessionId), MESSAGES)
  const list = readJson<Message[]>(p)
  const idx = list.findIndex((m) => m.id === messageId)
  if (idx < 0) return
  Object.assign(list[idx]!, patch)
  writeJson(p, list)
}

export function saveWorkflows(cfg: AppConfig, sessionId: string, workflows: Workflow[]): void {
  writeJson(join(sessionDir(cfg, sessionId), WORKFLOWS), workflows)
  touchMeta(cfg, sessionId)
}

export function listArtifacts(cfg: AppConfig, sessionId: string): string[] {
  const dir = artifactsDir(cfg, sessionId)
  if (!existsSync(dir)) return []
  const out: string[] = []
  const walk = (d: string, prefix: string) => {
    for (const name of readdirSync(d, { withFileTypes: true })) {
      const rel = prefix ? `${prefix}/${name.name}` : name.name
      if (name.isDirectory()) walk(join(d, name.name), rel)
      else out.push(rel)
    }
  }
  walk(dir, '')
  return out
}

export function readArtifact(cfg: AppConfig, sessionId: string, rel: string): string {
  const base = artifactsDir(cfg, sessionId)
  const full = join(base, rel)
  if (!isSubPath(base, full)) throw new Error('非法路径')
  return readFileSync(full, 'utf-8')
}

/** 修改会话标题（首条消息提取关键词后自动命名） */
export function renameSession(cfg: AppConfig, sessionId: string, title: string): void {
  const p = join(sessionDir(cfg, sessionId), META)
  if (!existsSync(p)) return
  const meta = JSON.parse(readFileSync(p, 'utf-8')) as SessionMeta
  meta.title = title
  meta.updatedAt = Date.now()
  writeJson(p, meta)
}

function touchMeta(cfg: AppConfig, sessionId: string): void {
  const p = join(sessionDir(cfg, sessionId), META)
  if (!existsSync(p)) return
  const meta = JSON.parse(readFileSync(p, 'utf-8')) as SessionMeta
  meta.updatedAt = Date.now()
  writeJson(p, meta)
}

function writeJson(path: string, data: unknown): void {
  writeFileSync(path, JSON.stringify(data, null, 2), 'utf-8')
}

function readJson<T>(path: string): T {
  if (!existsSync(path)) return [] as T
  return JSON.parse(readFileSync(path, 'utf-8')) as T
}

/** 读取会话的临时调度状态（开场澄清与待拍板/待审批门禁） */
export function loadSessionState(cfg: AppConfig, sessionId: string): SessionState {
  const p = join(sessionDir(cfg, sessionId), STATE)
  if (!existsSync(p)) return { pendingGates: {} }
  try {
    const raw = JSON.parse(readFileSync(p, 'utf-8')) as Partial<SessionState>
    return {
      pendingClarify: typeof raw.pendingClarify === 'string' ? raw.pendingClarify : undefined,
      pendingGates: raw.pendingGates && typeof raw.pendingGates === 'object' ? raw.pendingGates : {}
    }
  } catch {
    return { pendingGates: {} }
  }
}

/** 持久化会话的临时调度状态，应用重启后门禁卡片仍可继续响应 */
export function saveSessionState(cfg: AppConfig, sessionId: string, state: SessionState): void {
  const dir = sessionDir(cfg, sessionId)
  if (!existsSync(dir)) return
  writeJson(join(dir, STATE), state)
}

/** 校验并返回单个 AI 的跨会话记忆目录，防止 agentId 路径穿越 */
function resolveAgentMemoryDir(agentId: string): string {
  const root = memoryRoot()
  const dir = memoryDir(agentId)
  if (!agentId || !isSubPath(root, dir) || basename(dir) !== agentId) {
    throw new Error('非法记忆路径')
  }
  return dir
}

/** 读取某个 AI 的跨会话记忆文件（SOUL.md 人设 / MEMORY.md 长期记忆） */
export function readAgentMemory(agentId: string, which: 'SOUL' | 'MEMORY'): string {
  const p = join(resolveAgentMemoryDir(agentId), `${which}.md`)
  return existsSync(p) ? readFileSync(p, 'utf-8') : ''
}

/** 写入某个 AI 的跨会话记忆文件 */
export function writeAgentMemory(agentId: string, which: 'SOUL' | 'MEMORY', content: string): void {
  const dir = resolveAgentMemoryDir(agentId)
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, `${which}.md`), content, 'utf-8')
}

/** 首次使用时用 config 里的人设初始化 SOUL.md，不覆盖已有内容 */
export function ensureAgentSoul(agentId: string, role: string): void {
  const dir = resolveAgentMemoryDir(agentId)
  const p = join(dir, 'SOUL.md')
  if (!existsSync(p)) {
    mkdirSync(dir, { recursive: true })
    writeFileSync(p, role, 'utf-8')
  }
}

export function makeId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`
}

export function safeName(name: string): string {
  return basename(name.replace(/[\\/:*?"<>|]/g, '_'))
}
