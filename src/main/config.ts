import { app } from 'electron'
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'fs'
import { join, resolve } from 'path'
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
      agents: Array.isArray(raw.agents) && raw.agents.length ? raw.agents : def.agents,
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
 * 项目根：开发态用 cwd，打包态固定到用户指定的数据根目录。
 * 绿色版会解压到临时目录，不能用 exe 所在目录，否则历史会话会丢失。
 */
const DATA_ROOT = '<project-dir>'

export function projectRoot(): string {
  return app.isPackaged ? DATA_ROOT : process.cwd()
}

export function sessionsRoot(cfg: AppConfig): string {
  const p = cfg.sessionsDir
  return p.startsWith('D:') || p.startsWith('/') || p.startsWith('C:') ? p : resolve(projectRoot(), p)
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
