/// <reference types="vite/client" />

import type { AppConfig, Message, SessionData, SessionMeta, Workflow, WorkflowTask, Provider } from '../../shared/types'

declare global {
  interface Window {
    api: {
      config: {
        get: () => Promise<AppConfig>
        save: (cfg: AppConfig) => Promise<{ ok: boolean }>
      }
      provider: {
        test: (provider: Provider) => Promise<{ ok: boolean; message: string }>
      }
      session: {
        list: () => Promise<SessionMeta[]>
        create: (title: string) => Promise<SessionData>
        get: (sessionId: string) => Promise<SessionData | null>
        openFolder: (sessionId: string) => Promise<void>
        openArtifacts: (sessionId: string) => Promise<void>
      }
      artifact: {
        list: (sessionId: string) => Promise<string[]>
        read: (sessionId: string, rel: string) => Promise<string>
        open: (sessionId: string, rel: string) => Promise<void>
      }
      chat: {
        send: (sessionId: string, content: string, mentions: string[], mode: 'manager' | 'direct') => Promise<void>
      }
      task: {
        edit: (sessionId: string, workflowId: string, taskId: string, patch: Partial<WorkflowTask>) => Promise<boolean>
        rerun: (sessionId: string, workflowId: string, taskId: string) => Promise<void>
      }
      workflow: {
        get: (sessionId: string) => Promise<Workflow[]>
      }
      on: {
        message: (cb: (msg: Message) => void) => void
        taskUpdate: (cb: (p: { sessionId: string; taskId: string; patch: Partial<WorkflowTask> }) => void) => void
        workflowNew: (cb: (wf: Workflow) => void) => void
        workflowUpdate: (cb: (p: { sessionId: string; workflowId: string; status: string }) => void) => void
        agentStatus: (cb: (p: { agentId: string; status: string }) => void) => void
        log: (cb: (p: { level: string; text: string }) => void) => void
      }
    }
  }
}

export {}
