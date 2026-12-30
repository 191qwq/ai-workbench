import { app } from 'electron'
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'fs'
import { join, resolve, isAbsolute } from 'path'
import type { AppConfig, Agent, Provider } from '../shared/types'
import { DEFAULT_AGENTS, DEFAULT_PROVIDERS, OWNER_ID } from '../shared/types'

function configPath(): string {
  return join(app.getPath('userData'), 'config.json')
}

/** 背景图统一存放在 userData 下，避免原图被移动/删除后失效 */
export function backgroundImagePath(fileName: string): string {
  return join(app.getPath('userData'), fileName)
}

function defaultConfig(): AppConfig {
  return {
    providers: structuredClone(DEFAULT_PROVIDERS),
    agents: structuredClone(DEFAULT_AGENTS),
    sessionsDir: 'sessions',
    theme: 'dark',
    backgroundImage: '',
    backgroundFit: 'contain'
  }
}

export function loadConfig(): AppConfig {
  const p = configPath()
  if (!existsSync(p)) {
    const cfg = defaultConfig()
    saveConfig(cfg)
    return cfg
  }
  try {
    const raw = JSON.parse(readFileSync(p, 'utf-8')) as Partial<AppConfig>
    const def = defaultConfig()
    return {
      providers: Array.isArray(raw.providers) && raw.providers.length ? raw.providers : def.providers,
      agents: (Array.isArray(raw.agents) && raw.agents.length ? raw.agents : def.agents).map((a) => ({
        ...a,
        permission: a.permission === 'approve' || a.permission === 'read' ? a.permission : 'full'
      })),
      sessionsDir: raw.sessionsDir || def.sessionsDir,
      theme: raw.theme === 'light' ? 'light' : 'dark',
      backgroundImage: typeof raw.backgroundImage === 'string' ? raw.backgroundImage : '',
      backgroundFit: raw.backgroundFit === 'cover' || raw.backgroundFit === 'fill' ? raw.backgroundFit : 'contain'
    }
  } catch {
    return defaultConfig()
  }
}

export function saveConfig(cfg: AppConfig): void {
  const p = configPath()
  mkdirSync(join(p, '..'), { recursive: true })
  writeFileSync(p, JSON.stringify(cfg, null, 2), 'utf-8')
}

/**
 * 数据根目录（会话、产物都放这里）：
 * 1. 环境变量 QI_DATA_DIR —— 用户可显式指定，优先级最高
 * 2. 开发态用当前工作目录
 * 3. 绿色版 portable 用 PORTABLE_EXECUTABLE_DIR —— electron-builder 会把它设为原始 exe 所在目录，
 *    这样数据始终跟着 exe 走，即使 exe 被解压到临时目录运行也不会丢
 * 4. 兜底用 exe 所在目录
 */
export function projectRoot(): string {
  const envDir = process.env.QI_DATA_DIR
  if (envDir && envDir.trim()) return resolve(envDir.trim())
  if (!app.isPackaged) return process.cwd()
  const portableDir = process.env.PORTABLE_EXECUTABLE_DIR
  if (portableDir && portableDir.trim()) return resolve(portableDir.trim())
  return resolve(app.getPath('exe'), '..')
}

export function sessionsRoot(cfg: AppConfig): string {
  const p = cfg.sessionsDir
  return isAbsolute(p) || /^[a-zA-Z]:[\\/]/.test(p) ? p : resolve(projectRoot(), p)
}

/** 跨会话记忆根目录：<数据根>/memory */
export function memoryRoot(): string {
  return join(projectRoot(), 'memory')
}

/** 单个 AI 的跨会话记忆目录：<数据根>/memory/<agentId>/{SOUL.md,MEMORY.md} */
export function memoryDir(agentId: string): string {
  return join(memoryRoot(), agentId)
}

export function getProvider(cfg: AppConfig, id: string): Provider | undefined {
  return cfg.providers.find((p) => p.id === id)
}

export function getAgent(cfg: AppConfig, id: string): Agent | undefined {
  if (id === OWNER_ID) return undefined
  return cfg.agents.find((a) => a.id === id)
}

export function getManager(cfg: AppConfig): Agent | undefined {
  return cfg.agents.find((a) => a.isManager) ?? cfg.agents[0]
}
