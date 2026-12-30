// 共享类型：主进程与渲染进程都引用

export type ProviderPreset = 'deepseek' | 'openai' | 'ollama' | 'moonshot' | 'qwen' | 'custom'

export interface Provider {
  id: string
  name: string
  preset: ProviderPreset
  baseURL: string
  apiKey: string
  model: string
}

export type PermissionMode = 'full' | 'approve' | 'read'

export interface Agent {
  id: string
  name: string
  avatar: string        // emoji 字符或图片文件路径
  role: string          // 人设/职责描述
  providerId: string    // 使用哪个 API 配置
  isManager: boolean    // 是否为群管家
  color: string         // UI 标识色
  permission?: PermissionMode  // 权限档位：full 全权 / approve 写前需批准 / read 只读
}

export interface AppConfig {
  providers: Provider[]
  agents: Agent[]
  sessionsDir: string   // 会话根目录（相对项目根）
  theme: 'dark' | 'light'
  backgroundImage: string  // 背景图在 userData 下的文件名，空表示无
  backgroundFit: 'cover' | 'contain' | 'fill'  // 背景图填充方式：铺满裁切 / 完整显示 / 拉伸
}

export interface SessionMeta {
  id: string
  title: string
  createdAt: number
  updatedAt: number
}

export type MessageKind = 'text' | 'taskcard' | 'system' | 'artifact' | 'thought' | 'decision' | 'approval'

/** 决策卡片：AI 中途请求拍板（decision）或写文件前的权限批准（approval） */
export interface DecisionPayload {
  kind: 'decision' | 'approval'
  workflowId: string
  taskId: string
  agentId: string
  question: string
  options: string[]
  resolved?: boolean
  answer?: string
}

export interface Message {
  id: string
  sessionId: string
  senderId: string      // 'owner' 或 agent.id
  senderName: string
  avatar: string
  content: string
  kind: MessageKind
  mentions: string[]
  timestamp: number
  taskId?: string
  artifactCards?: Array<{ name: string; size: number; rel?: string }>  // 工作流结束时的产物卡片（含字节大小与相对路径）
  decision?: DecisionPayload
  report?: TaskOutcome  // 任务完成的结构化汇报
}

export type TaskStatus = 'pending' | 'running' | 'done' | 'error' | 'skipped' | 'blocked'

export interface TaskOutcome {
  outcome: 'succeeded' | 'failed'
  did: string       // 做了什么
  found: string     // 发现了什么
  remaining: string // 还剩什么
}

export interface WorkflowTask {
  id: string
  title: string
  assigneeId: string
  deps: string[]
  status: TaskStatus
  instruction: string
  outputHint?: string
  chatOnly?: boolean   // 纯群聊发言任务：不生成任何文件/产物
  result?: string
  report?: TaskOutcome // 结构化完成汇报
  decisionNote?: string // 群主对中途决策的回答
  artifacts: string[]
  startedAt?: number
  finishedAt?: number
}

export type WorkflowStatus = 'planning' | 'running' | 'done' | 'error'

export interface Workflow {
  id: string
  sessionId: string
  goal: string
  tasks: WorkflowTask[]
  status: WorkflowStatus
  createdAt: number
}

export interface SessionData {
  meta: SessionMeta
  messages: Message[]
  workflows: Workflow[]
}

/** 任务级决策/审批门禁（持久化到会话目录 state.json，重启不丢失） */
export interface PendingGate {
  sessionId: string
  workflowId: string
  taskId: string
  agentId: string
  messageId: string
  kind: 'decision' | 'approval'
  question: string
  options: string[]
  files?: Array<{ name: string; content: string }>
  text?: string
  isolate?: boolean
}

export interface SessionState {
  pendingClarify?: string
  pendingGates: Record<string, PendingGate>
}

// 主进程推送给渲染进程的事件
export interface IpcEvents {
  'message:new': Message
  'message:update': { sessionId: string; messageId: string; patch: Partial<Message> }
  'task:update': { sessionId: string; workflowId: string; taskId: string; patch: Partial<WorkflowTask> }
  'workflow:new': Workflow
  'workflow:update': { sessionId: string; workflowId: string; status: WorkflowStatus }
  'agent:status': { agentId: string; status: 'idle' | 'busy' | 'error' }
  'log': { level: 'info' | 'warn' | 'error'; text: string }
  'session:renamed': { sessionId: string; title: string }
}

export const OWNER_ID = 'owner'

export const DEFAULT_PROVIDERS: Provider[] = [
  {
    id: 'deepseek-default',
    name: 'DeepSeek',
    preset: 'deepseek',
    baseURL: 'https://api.deepseek.com/v1',
    apiKey: '',
    model: 'deepseek-chat'
  }
]

export const DEFAULT_AGENTS: Agent[] = [
  {
    id: 'manager',
    name: '管家',
    avatar: '🧭',
    role: '群管家。负责理解群主的目标，拆解成可执行的工作流，指派任务给合适的 AI，并在必要时调整分工。你只调度，不亲自写产物。',
    providerId: 'deepseek-default',
    isManager: true,
    color: '#7F77DD',
    permission: 'full'
  },
  {
    id: 'planner',
    name: '产品 AI',
    avatar: '📋',
    role: '产品与需求分析。负责把模糊需求整理成清晰的规格、清单和验收标准。',
    providerId: 'deepseek-default',
    isManager: false,
    color: '#1D9E75',
    permission: 'full'
  },
  {
    id: 'coder',
    name: '执行 AI',
    avatar: '⚙️',
    role: '通用执行者。负责写代码、生成文档、处理文件等具体产出工作。',
    providerId: 'deepseek-default',
    isManager: false,
    color: '#378ADD',
    permission: 'full'
  },
  {
    id: 'reviewer',
    name: '审核 AI',
    avatar: '🔍',
    role: '质量审核。负责检查其他 AI 的产物，指出问题并给出改进建议。',
    providerId: 'deepseek-default',
    isManager: false,
    color: '#BA7517',
    permission: 'full'
  }
]
