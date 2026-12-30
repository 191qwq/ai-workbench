import { contextBridge, ipcRenderer } from 'electron'
import type { AppConfig, Message, SessionData, SessionMeta, Workflow, WorkflowTask, Provider } from '../shared/types'

function onEvent<T>(channel: string, cb: (payload: T) => void): () => void {
  const listener = (_e: Electron.IpcRendererEvent, payload: T) => cb(payload)
  ipcRenderer.on(channel, listener)
  return () => {
    ipcRenderer.removeListener(channel, listener)
  }
}

const api = {
  config: {
    get: (): Promise<AppConfig> => ipcRenderer.invoke('config:get'),
    save: (cfg: AppConfig): Promise<{ ok: boolean }> => ipcRenderer.invoke('config:save', cfg)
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
    openArtifacts: (sessionId: string): Promise<void> => ipcRenderer.invoke('session:openArtifacts', sessionId),
    openShared: (sessionId: string): Promise<void> => ipcRenderer.invoke('session:openShared', sessionId),
    openPrivate: (sessionId: string, agentId: string): Promise<void> =>
      ipcRenderer.invoke('session:openPrivate', sessionId, agentId)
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
      ipcRenderer.invoke('chat:abort', sessionId),
    isGenerating: (sessionId: string): Promise<boolean> =>
      ipcRenderer.invoke('chat:isGenerating', sessionId)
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
    message: (cb: (msg: Message) => void) => onEvent<Message>('message:new', cb),
    messageUpdate: (
      cb: (p: { sessionId: string; messageId: string; patch: Partial<Message> }) => void
    ) => onEvent<{ sessionId: string; messageId: string; patch: Partial<Message> }>('message:update', cb),
    taskUpdate: (cb: (p: { sessionId: string; workflowId: string; taskId: string; patch: Partial<WorkflowTask> }) => void) =>
      onEvent<{ sessionId: string; workflowId: string; taskId: string; patch: Partial<WorkflowTask> }>('task:update', cb),
    workflowNew: (cb: (wf: Workflow) => void) => onEvent<Workflow>('workflow:new', cb),
    workflowUpdate: (cb: (p: { sessionId: string; workflowId: string; status: string }) => void) =>
      onEvent<{ sessionId: string; workflowId: string; status: string }>('workflow:update', cb),
    agentStatus: (cb: (p: { agentId: string; status: string }) => void) =>
      onEvent<{ agentId: string; status: string }>('agent:status', cb),
    log: (cb: (p: { level: string; text: string }) => void) =>
      onEvent<{ level: string; text: string }>('log', cb),
    genState: (cb: (p: { sessionId: string; active: boolean }) => void) =>
      onEvent<{ sessionId: string; active: boolean }>('gen:state', cb),
    sessionRenamed: (cb: (p: { sessionId: string; title: string }) => void) =>
      onEvent<{ sessionId: string; title: string }>('session:renamed', cb),
    openSettings: (cb: (tab?: string) => void) => onEvent<string | undefined>('menu:open-settings', cb)
  }
}

contextBridge.exposeInMainWorld('api', api)
