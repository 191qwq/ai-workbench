/// <reference types="vite/client" />

import type { AppConfig, Message, SessionData, SessionMeta, Workflow, WorkflowTask, Provider } from '../../shared/types'

declare global {
  interface Window {
    api: {
      config: {
        get: () => Promise<AppConfig>
        save: (cfg: AppConfig) => Promise<{ ok: boolean }>
      }
      appearance: {
        pickBackground: () => Promise<{ name: string; dataUrl: string } | null>
        getBackground: () => Promise<string | null>
      }
      provider: {
        test: (provider: Provider) => Promise<{ ok: boolean; message: string }>
      }
      session: {
        list: () => Promise<SessionMeta[]>
        create: (title: string) => Promise<SessionData>
        get: (sessionId: string) => Promise<SessionData | null>
        rename: (sessionId: string, title: string) => Promise<{ ok: boolean }>
        delete: (sessionId: string) => Promise<{ ok: boolean }>
        openFolder: (sessionId: string) => Promise<void>
        openArtifacts: (sessionId: string) => Promise<void>
        openShared: (sessionId: string) => Promise<void>
        openPrivate: (sessionId: string, agentId: string) => Promise<void>
      }
      artifact: {
        list: (sessionId: string) => Promise<string[]>
        read: (sessionId: string, rel: string) => Promise<string>
        open: (sessionId: string, rel: string) => Promise<void>
      }
      chat: {
        send: (sessionId: string, content: string, mentions: string[], mode: 'manager' | 'direct') => Promise<void>
        abort: (sessionId: string) => Promise<{ ok: boolean }>
        isGenerating: (sessionId: string) => Promise<boolean>
      }
      task: {
        edit: (sessionId: string, workflowId: string, taskId: string, patch: Partial<WorkflowTask>) => Promise<boolean>
        rerun: (sessionId: string, workflowId: string, taskId: string) => Promise<void>
      }
      workflow: {
        get: (sessionId: string) => Promise<Workflow[]>
      }
      decision: {
        answer: (sessionId: string, taskId: string, answer: string) => Promise<{ ok: boolean }>
      }
      memory: {
        get: (agentId: string, which: 'SOUL' | 'MEMORY') => Promise<string>
        save: (agentId: string, which: 'SOUL' | 'MEMORY', content: string) => Promise<{ ok: boolean }>
      }
      on: {
        message: (cb: (msg: Message) => void) => () => void
        messageUpdate: (cb: (p: { sessionId: string; messageId: string; patch: Partial<Message> }) => void) => () => void
        taskUpdate: (cb: (p: { sessionId: string; workflowId: string; taskId: string; patch: Partial<WorkflowTask> }) => void) => () => void
        workflowNew: (cb: (wf: Workflow) => void) => () => void
        workflowUpdate: (cb: (p: { sessionId: string; workflowId: string; status: string }) => void) => () => void
        agentStatus: (cb: (p: { agentId: string; status: string }) => void) => () => void
        log: (cb: (p: { level: string; text: string }) => void) => () => void
        genState: (cb: (p: { sessionId: string; active: boolean }) => void) => () => void
        sessionRenamed: (cb: (p: { sessionId: string; title: string }) => void) => () => void
        openSettings: (cb: (tab?: string) => void) => () => void
      }
    }
  }
}

export {}
