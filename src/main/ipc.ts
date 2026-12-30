import { BrowserWindow, ipcMain, shell, dialog } from 'electron'
import { join, extname } from 'path'
import { copyFileSync, existsSync, readFileSync, unlinkSync, mkdirSync } from 'fs'
import type { AppConfig, WorkflowTask } from '../shared/types'
import { loadConfig, saveConfig, backgroundImagePath } from './config'
import {
  createSession,
  listSessions,
  loadSession,
  deleteSession,
  artifactsDir,
  sharedDir,
  privateDir,
  listArtifacts,
  readArtifact,
  sessionDir,
  renameSession,
  readAgentMemory,
  writeAgentMemory,
  isSubPath
} from './session'
import { initWorkflow, handleOwnerMessage, answerDecision, editTask, rerunTask, abortSession, isGenerating } from './workflow'
import { testProvider } from './ai'
import type { Provider } from '../shared/types'

const MIME: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.bmp': 'image/bmp'
}

export function registerIpc(win: BrowserWindow): void {
  initWorkflow(win)

  // 背景图：从文件夹选一张，复制到 userData 下返回 dataURL
  ipcMain.handle('appearance:pickBackground', async () => {
    const res = await dialog.showOpenDialog(win, {
      title: '选择背景图',
      properties: ['openFile'],
      filters: [{ name: '图片', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp'] }]
    })
    if (res.canceled || !res.filePaths.length) return null
    const src = res.filePaths[0]
    const ext = extname(src).toLowerCase() || '.png'
    const name = `background${ext}`
    const dst = backgroundImagePath(name)
    try {
      const cfg = loadConfig()
      const prevName = cfg.backgroundImage
      copyFileSync(src, dst)
      if (prevName && prevName !== name) {
        const prevFull = backgroundImagePath(prevName)
        if (existsSync(prevFull)) {
          try { unlinkSync(prevFull) } catch { /* 忽略清理失败 */ }
        }
      }
      cfg.backgroundImage = name
      saveConfig(cfg)
      return { name, dataUrl: toDataUrl(dst, ext) }
    } catch (e) {
      dialog.showErrorBox('背景图设置失败', e instanceof Error ? e.message : String(e))
      return null
    }
  })

  // 读取当前背景图（启动时还原）
  ipcMain.handle('appearance:getBackground', () => {
    const cfg = loadConfig()
    if (!cfg.backgroundImage) return null
    const full = backgroundImagePath(cfg.backgroundImage)
    if (!existsSync(full)) return null
    return toDataUrl(full, extname(full).toLowerCase())
  })

  ipcMain.handle('config:get', () => loadConfig())
  ipcMain.handle('config:save', (_e, cfg: AppConfig) => {
    saveConfig(cfg)
    return { ok: true }
  })

  ipcMain.handle('provider:test', async (_e, provider: Provider) => testProvider(provider))

  ipcMain.handle('session:list', () => listSessions(loadConfig()))
  ipcMain.handle('session:create', (_e, title: string) => {
    const cfg = loadConfig()
    const meta = createSession(cfg, title || '新会话')
    const data = loadSession(cfg, meta.id)
    return data
  })
  ipcMain.handle('session:rename', (_e, sessionId: string, title: string) => {
    renameSession(loadConfig(), sessionId, title)
    return { ok: true }
  })
  ipcMain.handle('session:get', (_e, sessionId: string) => loadSession(loadConfig(), sessionId))
  ipcMain.handle('session:delete', (_e, sessionId: string) => {
    deleteSession(loadConfig(), sessionId)
    return { ok: true }
  })

  ipcMain.handle('session:openFolder', async (_e, sessionId: string) => {
    const cfg = loadConfig()
    await shell.openPath(sessionDir(cfg, sessionId))
  })
  ipcMain.handle('session:openArtifacts', async (_e, sessionId: string) => {
    const cfg = loadConfig()
    const dir = artifactsDir(cfg, sessionId)
    mkdirSync(dir, { recursive: true })
    await shell.openPath(dir)
  })
  ipcMain.handle('session:openShared', async (_e, sessionId: string) => {
    const cfg = loadConfig()
    const dir = sharedDir(cfg, sessionId)
    mkdirSync(dir, { recursive: true })
    await shell.openPath(dir)
  })
  ipcMain.handle('session:openPrivate', async (_e, sessionId: string, agentId: string) => {
    const cfg = loadConfig()
    const base = join(sessionDir(cfg, sessionId), 'private')
    const dir = privateDir(cfg, sessionId, agentId)
    if (!isSubPath(base, dir)) return
    mkdirSync(dir, { recursive: true })
    await shell.openPath(dir)
  })

  ipcMain.handle('artifact:list', (_e, sessionId: string) => listArtifacts(loadConfig(), sessionId))
  ipcMain.handle('artifact:read', (_e, sessionId: string, rel: string) =>
    readArtifact(loadConfig(), sessionId, rel)
  )
  ipcMain.handle('artifact:open', async (_e, sessionId: string, rel: string) => {
    const cfg = loadConfig()
    const base = artifactsDir(cfg, sessionId)
    const full = join(base, rel)
    if (!isSubPath(base, full)) return
    await shell.openPath(full)
  })

  ipcMain.handle(
    'chat:send',
    async (_e, sessionId: string, content: string, mentions: string[], mode: 'manager' | 'direct') => {
      const cfg = loadConfig()
      await handleOwnerMessage(cfg, sessionId, content, mentions, mode)
    }
  )

  ipcMain.handle(
    'task:edit',
    (_e, sessionId: string, workflowId: string, taskId: string, patch: Partial<WorkflowTask>) =>
      editTask(loadConfig(), sessionId, workflowId, taskId, patch)
  )

  ipcMain.handle('task:rerun', async (_e, sessionId: string, workflowId: string, taskId: string) => {
    await rerunTask(loadConfig(), sessionId, workflowId, taskId)
  })

  ipcMain.handle('chat:abort', (_e, sessionId: string) => {
    abortSession(loadConfig(), sessionId)
    return { ok: true }
  })

  ipcMain.handle('chat:isGenerating', (_e, sessionId: string) => isGenerating(sessionId))

  // 点决策/审批卡片：带 taskId 精确匹配门禁
  ipcMain.handle('decision:answer', async (_e, sessionId: string, taskId: string, answer: string) => {
    await answerDecision(loadConfig(), sessionId, taskId, answer)
    return { ok: true }
  })

  ipcMain.handle('workflow:get', (_e, sessionId: string) => loadSession(loadConfig(), sessionId)?.workflows ?? [])

  ipcMain.handle('memory:get', (_e, agentId: string, which: 'SOUL' | 'MEMORY') => readAgentMemory(agentId, which))
  ipcMain.handle('memory:save', (_e, agentId: string, which: 'SOUL' | 'MEMORY', content: string) => {
    writeAgentMemory(agentId, which, content)
    return { ok: true }
  })
}

function toDataUrl(path: string, ext: string): string {
  const mime = MIME[ext] || 'application/octet-stream'
  const buf = readFileSync(path)
  return `data:${mime};base64,${buf.toString('base64')}`
}
