import { contextBridge, ipcRenderer } from 'electron'
import type { AppConfig, Message, SessionData, SessionMeta, Workflow, WorkflowTask, Provider } from '../shared/types'

const api = {
  config: {
    get: (): Promise<AppConfig> => ipcRenderer.invoke('config:get'),
    save: (cfg: AppConfig): Promise<{ ok: boolean }> => ipcRenderer.invoke('config:save', cfg)
  },
  win: {
    close: (): Promise<void> => ipcRenderer.invoke('win:close'),
    minimize: (): Promise<void> => ipcRenderer.invoke('win:minimize'),
    toggleMaximize: (): Promise<boolean> => ipcRenderer.invoke('win:toggleMaximize')
  },
  appearance: {
    pickBackground: (): Promise<{ name: string; dataUrl: string } | null> =>
      ipcRenderer.invoke('appearance:pickBackground'),
    getBackground: (): Promise<string | null> => ipcRenderer.invoke('appearance:getBackground')
  },
  provider: {
    test: (provider: Provider): Promise<{ ok: boolean; message: string }> =>
      ipcRenderer.invoke('provider:test', provider)
  },
  session: {
    list: (): Promise<SessionMeta[]> => ipcRenderer.invoke('session:list'),
    create: (title: string): Promise<SessionData> => ipcRenderer.invoke('session:create', title),
    get: (sessionId: string): Promise<SessionData | null> => ipcRenderer.invoke('session:get', sessionId),
    rename: (sessionId: string, title: string): Promise<{ ok: boolean }> =>
      ipcRenderer.invoke('session:rename', sessionId, title),
    delete: (sessionId: string): Promise<{ ok: boolean }> => ipcRenderer.invoke('session:delete', sessionId),
    openFolder: (sessionId: string): Promise<void> => ipcRenderer.invoke('session:openFolder', sessionId),
    openArtifacts: (sessionId: string): Promise<void> => ipcRenderer.invoke('session:openArtifacts', sessionId)
  },
  artifact: {
    list: (sessionId: string): Promise<string[]> => ipcRenderer.invoke('artifact:list', sessionId),
    read: (sessionId: string, rel: string): Promise<string> => ipcRenderer.invoke('artifact:read', sessionId, rel),
    open: (sessionId: string, rel: string): Promise<void> => ipcRenderer.invoke('artifact:open', sessionId, rel)
  },
  chat: {
    send: (sessionId: string, content: string, mentions: string[], mode: 'manager' | 'direct'): Promise<void> =>
      ipcRenderer.invoke('chat:send', sessionId, content, mentions, mode),
    abort: (sessionId: string): Promise<{ ok: boolean }> =>
      ipcRenderer.invoke('chat:abort', sessionId)
  },
  task: {
    edit: (
      sessionId: string,
      workflowId: string,
      taskId: string,
      patch: Partial<WorkflowTask>
    ): Promise<boolean> => ipcRenderer.invoke('task:edit', sessionId, workflowId, taskId, patch),
    rerun: (sessionId: string, workflowId: string, taskId: string): Promise<void> =>
      ipcRenderer.invoke('task:rerun', sessionId, workflowId, taskId)
  },
  workflow: {
    get: (sessionId: string): Promise<Workflow[]> => ipcRenderer.invoke('workflow:get', sessionId)
  },
  decision: {
    answer: (sessionId: string, taskId: string, answer: string): Promise<{ ok: boolean }> =>
      ipcRenderer.invoke('decision:answer', sessionId, taskId, answer)
  },
  memory: {
    get: (agentId: string, which: 'SOUL' | 'MEMORY'): Promise<string> =>
      ipcRenderer.invoke('memory:get', agentId, which),
    save: (agentId: string, which: 'SOUL' | 'MEMORY', content: string): Promise<{ ok: boolean }> =>
      ipcRenderer.invoke('memory:save', agentId, which, content)
  },
  on: {
    message: (cb: (msg: Message) => void) => ipcRenderer.on('message:new', (_e, msg) => cb(msg)),
    messageUpdate: (
      cb: (p: { sessionId: string; messageId: string; patch: Partial<Message> }) => void
    ) => ipcRenderer.on('message:update', (_e, p) => cb(p)),
    taskUpdate: (cb: (p: { sessionId: string; workflowId: string; taskId: string; patch: Partial<WorkflowTask> }) => void) =>
      ipcRenderer.on('task:update', (_e, p) => cb(p)),
    workflowNew: (cb: (wf: Workflow) => void) => ipcRenderer.on('workflow:new', (_e, wf) => cb(wf)),
    workflowUpdate: (cb: (p: { sessionId: string; workflowId: string; status: string }) => void) =>
      ipcRenderer.on('workflow:update', (_e, p) => cb(p)),
    agentStatus: (cb: (p: { agentId: string; status: string }) => void) =>
      ipcRenderer.on('agent:status', (_e, p) => cb(p)),
    log: (cb: (p: { level: string; text: string }) => void) =>
      ipcRenderer.on('log', (_e, p) => cb(p)),
    genState: (cb: (p: { sessionId: string; active: boolean }) => void) =>
      ipcRenderer.on('gen:state', (_e, p) => cb(p)),
    sessionRenamed: (cb: (p: { sessionId: string; title: string }) => void) =>
      ipcRenderer.on('session:renamed', (_e, p) => cb(p)),
    openSettings: (cb: (tab?: string) => void) => ipcRenderer.on('menu:open-settings', (_e, tab?: string) => cb(tab))
  }
}

contextBridge.exposeInMainWorld('api', api)
