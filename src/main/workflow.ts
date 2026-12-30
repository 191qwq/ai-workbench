import { BrowserWindow } from 'electron'
import { writeFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync } from 'fs'
import { join, dirname, extname } from 'path'
import type { AppConfig, Agent, Message, Workflow, WorkflowTask, TaskStatus, TaskOutcome, DecisionPayload, PermissionMode, PendingGate } from '../shared/types'
import { OWNER_ID } from '../shared/types'
import { chat, chatStream, chatJSON, isAbortError, type ChatMessage } from './ai'
import { getProvider, getAgent, getManager } from './config'
import {
  artifactsDir,
  sharedDir,
  privateDir,
  appendMessage,
  patchMessage,
  saveWorkflows,
  listArtifacts,
  loadSession,
  loadSessionState,
  saveSessionState,
  renameSession,
  readAgentMemory,
  ensureAgentSoul,
  makeId,
  safeName,
  isSubPath
} from './session'

let win: BrowserWindow | null = null
const running = new Set<string>()
/** 每个会话当前的生成控制器，用于随时终止 */
const controllers = new Map<string, AbortController>()

export function isGenerating(sessionId: string): boolean {
  return controllers.has(sessionId)
}

function getPendingClarify(cfg: AppConfig, sessionId: string): string | undefined {
  return loadSessionState(cfg, sessionId).pendingClarify
}

function setPendingClarify(cfg: AppConfig, sessionId: string, goal: string | undefined): void {
  const state = loadSessionState(cfg, sessionId)
  if (goal === undefined) delete state.pendingClarify
  else state.pendingClarify = goal
  saveSessionState(cfg, sessionId, state)
}

function listPendingGates(cfg: AppConfig, sessionId: string): PendingGate[] {
  return Object.values(loadSessionState(cfg, sessionId).pendingGates)
}

function getPendingGate(cfg: AppConfig, sessionId: string, taskId: string): PendingGate | undefined {
  return loadSessionState(cfg, sessionId).pendingGates[taskId]
}

function setPendingGate(cfg: AppConfig, gate: PendingGate): void {
  const state = loadSessionState(cfg, gate.sessionId)
  state.pendingGates[gate.taskId] = gate
  saveSessionState(cfg, gate.sessionId, state)
}

function deletePendingGate(cfg: AppConfig, sessionId: string, taskId: string): void {
  const state = loadSessionState(cfg, sessionId)
  if (taskId in state.pendingGates) {
    delete state.pendingGates[taskId]
    saveSessionState(cfg, sessionId, state)
  }
}

function clearPendingState(cfg: AppConfig, sessionId: string): void {
  saveSessionState(cfg, sessionId, { pendingGates: {} })
}

export function initWorkflow(window: BrowserWindow): void {
  win = window
}

function emit(channel: string, payload: unknown): void {
  win?.webContents.send(channel, payload)
}

function genState(sessionId: string, active: boolean): void {
  emit('gen:state', { sessionId, active })
}

/** 开始一轮生成：创建可终止的控制器 */
function beginGen(sessionId: string): AbortController {
  controllers.get(sessionId)?.abort()
  const controller = new AbortController()
  controllers.set(sessionId, controller)
  genState(sessionId, true)
  return controller
}

function endGen(sessionId: string, controller: AbortController): void {
  if (controllers.get(sessionId) === controller) {
    controllers.delete(sessionId)
    genState(sessionId, false)
  }
}

/** 用户点击停止：终止当前会话所有进行中的 AI 调用与后续任务 */
export function abortSession(cfg: AppConfig, sessionId: string): void {
  const controller = controllers.get(sessionId)
  if (controller) {
    controller.abort()
    controllers.delete(sessionId)
    genState(sessionId, false)
  }
  // 把进行中 / 等待决策的任务标记为已跳过
  const workflows = loadWorkflows(cfg, sessionId)
  let changed = false
  for (const wf of workflows) {
    for (const t of wf.tasks) {
      if (t.status === 'running' || t.status === 'blocked') {
        t.status = 'skipped'
        t.result = '已由群主终止'
        t.finishedAt = Date.now()
        changed = true
        emit('task:update', { sessionId, workflowId: wf.id, taskId: t.id, patch: { status: 'skipped', result: '已由群主终止', finishedAt: t.finishedAt } })
      }
    }
    if (wf.status === 'running') {
      wf.status = 'done'
      changed = true
      emit('workflow:update', { sessionId, workflowId: wf.id, status: 'done' })
    }
  }
  if (changed) saveWorkflows(cfg, sessionId, workflows)
  clearPendingState(cfg, sessionId)
  for (const a of cfg.agents) setAgentStatus(a.id, 'idle')
  systemMessage(cfg, sessionId, '已终止本次生成')
}

function log(text: string, level: 'info' | 'warn' | 'error' = 'info'): void {
  emit('log', { level, text })
}

function pushMessage(cfg: AppConfig, msg: Message): void {
  appendMessage(cfg, msg.sessionId, msg)
  emit('message:new', msg)
}

function updateMessage(cfg: AppConfig, sessionId: string, messageId: string, patch: Partial<Message>): void {
  patchMessage(cfg, sessionId, messageId, patch)
  emit('message:update', { sessionId, messageId, patch })
}

function pushTask(
  cfg: AppConfig,
  sessionId: string,
  workflowId: string,
  taskId: string,
  patch: Partial<WorkflowTask>
): void {
  emit('task:update', { sessionId, workflowId, taskId, patch })
  // 仅在任务进入活跃/等待状态时同步工作流为运行中，避免终态更新误覆写状态
  if (patch.status === 'pending' || patch.status === 'running' || patch.status === 'blocked') {
    emit('workflow:update', { sessionId, workflowId, status: 'running' })
  }
}

function setAgentStatus(agentId: string, status: 'idle' | 'busy' | 'error'): void {
  emit('agent:status', { agentId, status })
}

/** 系统消息 */
function systemMessage(cfg: AppConfig, sessionId: string, content: string): void {
  pushMessage(cfg, {
    id: makeId('msg'),
    sessionId,
    senderId: 'system',
    senderName: '系统',
    avatar: '·',
    content,
    kind: 'system',
    mentions: [],
    timestamp: Date.now()
  })
}

/** 从首条消息提取关键词作为会话名（本地规则，不额外烧 API） */
function deriveSessionTitle(content: string): string {
  let s = content
    .replace(/@[^\s@]+/g, '')          // 去掉 @提及
    .replace(/\s+/g, ' ')              // 合并空白
    .replace(/^[，。！？、,.!?：:\s]+/, '') // 去开头标点
    .trim()
  // 去掉常见客套前缀
  s = s.replace(/^(请|帮我|帮忙|麻烦|我想|我要|能不能|给大家|你们几个|各位)/, '').trim()
  // 取到第一个句末标点，长度上限 24 字
  const first = s.split(/[。！？!?\n]/)[0] || s
  const title = first.length > 24 ? first.slice(0, 24) + '…' : first
  return title || '新会话'
}

/** 判断是否为默认会话名（需要被关键词命名替换） */
function isDefaultTitle(title: string): boolean {
  return !title || title === '新会话' || /^会话\s*\d/.test(title)
}

/** 群主发消息入口：@了管家或指定模式则触发工作流 */
export async function handleOwnerMessage(
  cfg: AppConfig,
  sessionId: string,
  content: string,
  mentions: string[],
  mode: 'manager' | 'direct'
): Promise<void> {
  // 默认命名的会话，在群主第一条消息时按关键词自动命名
  const meta = loadSession(cfg, sessionId)?.meta
  if (meta && isDefaultTitle(meta.title)) {
    const title = deriveSessionTitle(content)
    renameSession(cfg, sessionId, title)
    emit('session:renamed', { sessionId, title })
  }

  pushMessage(cfg, {
    id: makeId('msg'),
    sessionId,
    senderId: OWNER_ID,
    senderName: '你',
    avatar: '👤',
    content,
    kind: 'text',
    mentions,
    timestamp: Date.now()
  })

  // 最高优先：若某任务正在等待群主拍板/批准，这条消息视为对该门禁的回答
  // 点卡片走 answerDecision 精确匹配；自由打字时若仅有一个等待门禁则兜底回答它
  const gates = listPendingGates(cfg, sessionId)
  if (gates.length === 1) {
    await answerGate(cfg, gates[0]!, content)
    return
  }
  if (gates.length > 1) {
    systemMessage(cfg, sessionId, `当前有 ${gates.length} 个任务在等你拍板，请直接点对应卡片上的选项回答`)
    return
  }

  if (mode === 'direct') {
    // 直接指派给所有被 @ 的 AI（去重且保持选择顺序）
    const targets = [...new Set(mentions)]
      .map((id) => getAgent(cfg, id))
      .filter((a): a is Agent => !!a)
    if (targets.length) {
      const controller = beginGen(sessionId)
      try {
        await runDirectTask(cfg, sessionId, content, targets, controller.signal)
      } finally {
        endGen(sessionId, controller)
      }
    } else {
      systemMessage(cfg, sessionId, '请 @ 一位 AI 来指派任务')
    }
    return
  }

  // 若上一轮管家已询问需求，这条消息视为群主的回答，合并后正式拆解执行
  const askedGoal = getPendingClarify(cfg, sessionId)
  if (askedGoal !== undefined) {
    setPendingClarify(cfg, sessionId, undefined)
    const mergedGoal = `${askedGoal}\n\n群主补充要求：${content}`
    const controller = beginGen(sessionId)
    try {
      await planWorkflow(cfg, sessionId, mergedGoal, controller.signal)
    } finally {
      endGen(sessionId, controller)
    }
    return
  }

  // 做事之前先单独询问群主大致需要什么样子，不直接开干
  await clarifyGoal(cfg, sessionId, content)
}

/**
 * 管家在动手前先单独询问群主需求。
 * 由管家 AI 结合目标生成一条简短的确认问题；失败则降级为固定问法。
 */
async function clarifyGoal(cfg: AppConfig, sessionId: string, goal: string): Promise<void> {
  const manager = getManager(cfg)
  if (!manager) {
    systemMessage(cfg, sessionId, '没有可用的群管家，请在设置里指定')
    return
  }
  const provider = getProvider(cfg, manager.providerId)
  if (!provider) {
    systemMessage(cfg, sessionId, `管家 [${manager.name}] 的 API 未配置`)
    return
  }

  const controller = beginGen(sessionId)
  setAgentStatus(manager.id, 'busy')
  systemMessage(cfg, sessionId, `${manager.name} 正在确认需求…`)

  const fallback = `收到～动手前想先跟你确认一下：关于「${goal.slice(0, 60)}」，你大致想要什么样子？比如做成什么形式、需要哪些内容或产物、有没有特别的要求。回一句我就安排大家开工。`

  let question = fallback
  let skipClarify = false
  try {
    const reply = await chat(
      provider,
      [
        {
          role: 'system',
          content: `你是群聊里的 AI 群管家。群主刚说了一句话，你要判断是否需要在安排大家动手之前先向群主确认需求。
规则：
- 如果是简单纯聊天/打招呼/自我介绍（例如「大家好」「打个招呼」「你们聊聊」），或者群主的目标已经足够具体明确、可直接开工，直接只回复 <<<READY>>>，不要追问。
- 如果目标过于模糊、缺少关键形式或要求（例如「帮我做个网页」「整理一下」），用简短、自然的群聊口吻问 1-3 个最关键的问题。
- 不要自作主张假设要写代码或生成文件，不要拆解任务、不要列步骤，追问时不超过 120 字。`
        },
        { role: 'user', content: `群主说：${goal}` }
      ],
      { temperature: 0.4, maxTokens: 220, signal: controller.signal }
    )
    const trimmed = reply.trim()
    if (/^<<<READY>>>$/i.test(trimmed)) {
      skipClarify = true
    } else if (trimmed) {
      question = trimmed
    }
  } catch (e) {
    if (!isAbortError(e, controller.signal)) {
      log(`clarifyGoal 降级为默认问法：${e instanceof Error ? e.message : String(e)}`, 'warn')
    } else {
      endGen(sessionId, controller)
      setAgentStatus(manager.id, 'idle')
      return
    }
  }

  if (controller.signal.aborted) {
    endGen(sessionId, controller)
    setAgentStatus(manager.id, 'idle')
    return
  }

  if (skipClarify) {
    setPendingClarify(cfg, sessionId, undefined)
    try {
      await planWorkflow(cfg, sessionId, goal, controller.signal)
    } finally {
      endGen(sessionId, controller)
    }
    return
  }

  setPendingClarify(cfg, sessionId, goal)
  pushMessage(cfg, {
    id: makeId('msg'),
    sessionId,
    senderId: manager.id,
    senderName: manager.name,
    avatar: manager.avatar,
    content: question,
    kind: 'text',
    mentions: [OWNER_ID],
    timestamp: Date.now()
  })
  setAgentStatus(manager.id, 'idle')
  endGen(sessionId, controller)
}

/** 群管家拆解任务 → 生成工作流 */
async function planWorkflow(cfg: AppConfig, sessionId: string, goal: string, signal?: AbortSignal): Promise<void> {
  const manager = getManager(cfg)
  if (!manager) {
    systemMessage(cfg, sessionId, '没有可用的群管家，请在设置里指定')
    return
  }
  const provider = getProvider(cfg, manager.providerId)
  if (!provider) {
    systemMessage(cfg, sessionId, `管家 [${manager.name}] 的 API 未配置`)
    return
  }

  systemMessage(cfg, sessionId, `${manager.name} 正在拆解任务…`)
  setAgentStatus(manager.id, 'busy')

  const availableAgents = cfg.agents.filter((a) => !a.isManager)
  const agentList = availableAgents
    .map((a) => `- ${a.id} | ${a.name}：${a.role}`)
    .join('\n')

  const systemPrompt = `你是群聊里的 AI 群管家。你的职责是把群主的目标拆解成可执行的工作流，然后指派给合适的 AI 成员。
你只负责调度，不亲自写产物。

可用的 AI 成员：
${agentList || '- （暂无成员，可创建通用任务）'}

首要判断：群主要的是「纯对话」还是「产出文件」？
- 纯对话：打招呼、问好、闲聊、自我介绍、发表观点、讨论、简单问答、只要一段文字等。这类任务一律 chatOnly=true、outputHint 留空，绝对不要生成代码、文档、测试用例或任何文件。
- 产出文件：明确要求写/生成/制作某个文件、代码、页面、报告、清单等。这类才 chatOnly=false 并填 outputHint。
- 宁可少生成文件，也不要把聊天脑补成工程任务。

规则：
1. 严格按群主确认后的真实意图拆解，绝对不要自作主张脑补成写代码/测试/审核/整理规格文档等工程任务。
2. 群主说「你们几个 / 大家 / 各自 / 都来」时，要拆成多个任务，分别指派给不同的 AI 成员，让它们各自发言或分工，不要只派给一个人。
3. 每个任务要具体、可执行，instruction 写清楚给执行 AI 的具体要求；纯对话任务的 instruction 要明确「只用自然口吻在群里说话，不要产出任何文件或代码」。
4. 任务之间用 dependsOn 表达依赖（填任务 id），无依赖填空数组。
5. assigneeId 必须是上面的成员 id 之一；如果没有合适成员，用第一个成员 id。
6. outputHint 是期望的产物文件名（含扩展名），只有 chatOnly=false 且确实要写文件时才填，纯对话必须留空。
7. 任务数量控制在 1-6 个。
8. 输出严格的 JSON，不要包裹在代码块里，格式：
{"goal":"目标概述","tasks":[{"id":"t1","title":"短标题","assigneeId":"成员id","dependsOn":[],"instruction":"具体要求","chatOnly":true,"outputHint":""}]}`

  try {
    const result = await chatJSON<{ goal?: string; tasks?: Array<Record<string, unknown>> }>(
      provider,
      [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: `群主的目标：${goal}` }
      ],
      { temperature: 0.3, signal }
    )

    const validAssigneeIds = new Set(
      (availableAgents.length ? availableAgents : cfg.agents).map((a) => a.id)
    )
    const fallbackAssigneeId = (availableAgents[0] ?? cfg.agents[0])?.id ?? 'coder'

    const tasks: WorkflowTask[] = (result.tasks ?? []).map((t, i) => {
      const outputHint = typeof t['outputHint'] === 'string' ? t['outputHint'].trim() : ''
      const chatOnly = t['chatOnly'] === true || (t['chatOnly'] !== false && !outputHint)
      const rawAssignee = typeof t['assigneeId'] === 'string' ? t['assigneeId'].trim() : ''
      const assigneeId = validAssigneeIds.has(rawAssignee) ? rawAssignee : fallbackAssigneeId
      if (rawAssignee && assigneeId !== rawAssignee) {
        log(`planWorkflow 任务「${String(t['title'] ?? i + 1)}」执行者 ${rawAssignee} 无效或为管家，已回退为 ${assigneeId}`, 'warn')
      }
      return {
        id: typeof t['id'] === 'string' ? t['id'] : `t${i + 1}`,
        title: String(t['title'] ?? `任务 ${i + 1}`),
        assigneeId,
        deps: Array.isArray(t['dependsOn']) ? (t['dependsOn'] as unknown[]).map(String) : [],
        status: 'pending' as TaskStatus,
        instruction: String(t['instruction'] ?? goal),
        chatOnly,
        outputHint: chatOnly ? undefined : (outputHint || undefined),
        artifacts: []
      }
    })

    if (!tasks.length) throw new Error('管家没有拆解出任何任务')

    const workflow: Workflow = {
      id: makeId('wf'),
      sessionId,
      goal: result.goal ?? goal,
      tasks,
      status: 'running',
      createdAt: Date.now()
    }

    const workflows = loadWorkflows(cfg, sessionId)
    workflows.unshift(workflow)
    saveWorkflows(cfg, sessionId, workflows)
    emit('workflow:new', workflow)

    // 管家在群里发任务卡片
    const lines = tasks.map((t, i) => {
      const who = getAgent(cfg, t.assigneeId)?.name ?? t.assigneeId
      return `${i + 1}. ${t.title} → @${who}${t.deps.length ? `（依赖 ${t.deps.join(',')}）` : ''}`
    })
    pushMessage(cfg, {
      id: makeId('msg'),
      sessionId,
      senderId: manager.id,
      senderName: manager.name,
      avatar: manager.avatar,
      content: `收到，拆成 ${tasks.length} 步：\n${lines.join('\n')}`,
      kind: 'taskcard',
      mentions: tasks.map((t) => t.assigneeId),
      timestamp: Date.now(),
      taskId: workflow.id
    })

    setAgentStatus(manager.id, 'idle')
    if (!signal?.aborted) {
      await executeWorkflow(cfg, sessionId, workflow.id, signal)
    }
  } catch (e) {
    setAgentStatus(manager.id, 'error')
    if (!isAbortError(e, signal)) {
      const msg = e instanceof Error ? e.message : String(e)
      systemMessage(cfg, sessionId, `管家拆解失败：${msg}`)
      log(`planWorkflow error: ${msg}`, 'error')
    }
  }
}

function loadWorkflows(cfg: AppConfig, sessionId: string): Workflow[] {
  return loadSession(cfg, sessionId)?.workflows ?? []
}

/** 按顺序执行工作流（拓扑递推，每轮跑所有依赖已完成的 pending 任务） */
export async function executeWorkflow(
  cfg: AppConfig,
  sessionId: string,
  workflowId: string,
  signal?: AbortSignal
): Promise<void> {
  const key = `${sessionId}:${workflowId}`
  if (running.has(key)) return
  running.add(key)

  try {
    const workflows = loadWorkflows(cfg, sessionId)
    const wf = workflows.find((w) => w.id === workflowId)
    if (!wf) return

    const failedDeps = new Set<string>(
      wf.tasks.filter((t) => t.status === 'error').map((t) => t.id)
    )

    while (true) {
      if (signal?.aborted) return
      const current = loadWorkflows(cfg, sessionId).find((w) => w.id === workflowId)
      if (!current) break
      for (const t of current.tasks) {
        if (t.status === 'error') failedDeps.add(t.id)
      }
      // 若前置任务失败（或被级联跳过），立即跳过依赖它的 pending 任务，避免静默卡死
      let cascaded = false
      for (const t of current.tasks) {
        if (t.status === 'pending' && t.deps.some((d) => failedDeps.has(d))) {
          const finishedAt = Date.now()
          patchTask(cfg, sessionId, workflowId, t.id, {
            status: 'skipped',
            result: '前置任务执行失败，已跳过',
            finishedAt
          })
          failedDeps.add(t.id)
          cascaded = true
        }
      }
      if (cascaded) continue

      const ready = current.tasks.filter(
        (t) => t.status === 'pending' && t.deps.every((d) => {
          const dep = current.tasks.find((x) => x.id === d)
          return !dep || dep.status === 'done' || dep.status === 'skipped'
        })
      )
      if (!ready.length) break

      // 并行写隔离：同一轮有多个产出任务时，各自写进 artifacts/<taskId>/ 子目录，避免同名文件互相覆盖
      const parallel = ready.length > 1
      await Promise.all(ready.map((t) => runTask(cfg, sessionId, workflowId, t.id, signal, parallel)))
    }

    if (signal?.aborted) return
    const final = loadWorkflows(cfg, sessionId).find((w) => w.id === workflowId)
    if (final) {
      // 有 blocked 任务时工作流保持运行中，等待群主决策，不判完成
      const hasBlocked = final.tasks.some((t) => t.status === 'blocked')
      if (hasBlocked) {
        final.status = 'running'
        const workflows = loadWorkflows(cfg, sessionId)
        const idx = workflows.findIndex((w) => w.id === workflowId)
        if (idx >= 0) workflows[idx] = final
        saveWorkflows(cfg, sessionId, workflows)
        return
      }
      const hasError = final.tasks.some((t) => t.status === 'error')
      const hasUnfinished = final.tasks.some((t) => t.status === 'pending' || t.status === 'running')
      const status = hasError || hasUnfinished ? 'error' : 'done'
      final.status = status
      const workflows = loadWorkflows(cfg, sessionId)
      const idx = workflows.findIndex((w) => w.id === workflowId)
      if (idx >= 0) workflows[idx] = final
      saveWorkflows(cfg, sessionId, workflows)
      emit('workflow:update', { sessionId, workflowId, status })
      const cards = collectArtifactCards(
        cfg,
        sessionId,
        final.tasks.filter((t) => t.status === 'done').flatMap((t) => t.artifacts)
      )
      systemMessage(
        cfg,
        sessionId,
        status !== 'done' ? '部分任务失败或未完成，请查看工作流'
          : cards.length ? '任务全部完成，产物已落盘'
          : '本轮对话完成'
      )
      if (cards.length) pushArtifactCards(cfg, sessionId, cards)
    }
  } finally {
    running.delete(key)
  }
}

/** 收集本次工作流产物及其字节大小，用于对话末尾的卡片展示 */
function collectArtifactCards(
  cfg: AppConfig,
  sessionId: string,
  names: string[]
): Array<{ name: string; size: number; rel: string }> {
  const dir = artifactsDir(cfg, sessionId)
  const seen = new Set<string>()
  const out: Array<{ name: string; size: number; rel: string }> = []
  for (const name of names) {
    if (seen.has(name)) continue
    seen.add(name)
    try {
      const full = join(dir, name)
      if (!isSubPath(dir, full)) continue
      out.push({ name: name.split('/').pop() || name, rel: name, size: statSync(full).size })
    } catch {
      out.push({ name: name.split('/').pop() || name, rel: name, size: 0 })
    }
  }
  return out
}

/** 对话结束时以文件卡片形式展示产物 */
function pushArtifactCards(
  cfg: AppConfig,
  sessionId: string,
  cards: Array<{ name: string; size: number; rel: string }>
): void {
  pushMessage(cfg, {
    id: makeId('msg'),
    sessionId,
    senderId: 'system',
    senderName: '产物汇总',
    avatar: '📦',
    content: `本次共生成 ${cards.length} 个产物`,
    kind: 'artifact',
    mentions: [],
    timestamp: Date.now(),
    artifactCards: cards
  })
}

/** 执行单个任务：组装上下文 → 调 AI → 决策/审批门禁 → 解析产物 → 落盘 → 群里播报 */
async function runTask(
  cfg: AppConfig,
  sessionId: string,
  workflowId: string,
  taskId: string,
  signal?: AbortSignal,
  parallel = false
): Promise<void> {
  const workflows = loadWorkflows(cfg, sessionId)
  const wf = workflows.find((w) => w.id === workflowId)
  const task = wf?.tasks.find((t) => t.id === taskId)
  if (!wf || !task) return

  const agent = getAgent(cfg, task.assigneeId)
  if (!agent) {
    patchTask(cfg, sessionId, workflowId, taskId, { status: 'error', result: '执行者不存在' })
    return
  }
  const provider = getProvider(cfg, agent.providerId)
  if (!provider) {
    patchTask(cfg, sessionId, workflowId, taskId, { status: 'error', result: `${agent.name} 的 API 未配置` })
    setAgentStatus(agent.id, 'error')
    return
  }

  const permission: PermissionMode = agent.permission ?? 'full'
  patchTask(cfg, sessionId, workflowId, taskId, { status: 'running', startedAt: Date.now() })
  setAgentStatus(agent.id, 'busy')

  const messages: ChatMessage[] = [
    { role: 'system', content: buildWorkerSystemPrompt(cfg, sessionId, agent, !!task.chatOnly, permission) },
    { role: 'user', content: buildTaskPrompt(cfg, sessionId, wf, task) }
  ]

  const streamMsgId = makeId('msg')
  let streamStarted = false
  let lastEmit = 0
  let lastPreview = ''
  const streamCreatedAt = Date.now()

  const emitStream = (raw: string) => {
    const preview = stripStreamingProtocols(raw)
    if (!preview) return
    const now = Date.now()
    if (!streamStarted) {
      streamStarted = true
      lastEmit = now
      lastPreview = preview
      emit('message:new', {
        id: streamMsgId,
        sessionId,
        senderId: agent.id,
        senderName: agent.name,
        avatar: agent.avatar,
        content: preview,
        kind: 'text',
        mentions: [],
        timestamp: streamCreatedAt,
        taskId
      } satisfies Message)
      return
    }
    if (preview !== lastPreview && now - lastEmit >= 80) {
      lastEmit = now
      lastPreview = preview
      emit('message:update', {
        sessionId,
        messageId: streamMsgId,
        patch: { content: preview }
      })
    }
  }

  const finalizeGateMessage = (gateMsg: Message) => {
    appendMessage(cfg, sessionId, gateMsg)
    if (streamStarted) {
      emit('message:update', {
        sessionId,
        messageId: streamMsgId,
        patch: {
          content: gateMsg.content,
          kind: gateMsg.kind,
          mentions: gateMsg.mentions,
          decision: gateMsg.decision
        }
      })
    } else {
      emit('message:new', gateMsg)
    }
  }

  try {
    if (signal?.aborted) return
    const reply = await chatStream(provider, messages, { temperature: 0.7, signal }, emitStream)
    const parsed = parseArtifacts(reply)
    const decision = parseDecision(parsed.text)
    const outcome = parseOutcome(decision.text)
    const text = outcome.text
    const report = outcome.outcome
    // 纯对话或只读权限：一律不落盘任何文件
    const files = task.chatOnly || permission === 'read' ? [] : parsed.files

    // 决策门禁：AI 中途请求群主拍板，任务转 blocked，等回答后带着答案重跑
    if (decision.request) {
      const messageId = streamStarted ? streamMsgId : makeId('msg')
      const gate: PendingGate = {
        sessionId, workflowId, taskId, agentId: agent.id, messageId,
        kind: 'decision',
        question: decision.request.question,
        options: decision.request.options
      }
      setPendingGate(cfg, gate)
      patchTask(cfg, sessionId, workflowId, taskId, { status: 'blocked' })
      setAgentStatus(agent.id, 'idle')
      finalizeGateMessage({
        id: messageId,
        sessionId,
        senderId: agent.id,
        senderName: agent.name,
        avatar: agent.avatar,
        content: text || decision.request.question,
        kind: 'decision',
        mentions: [OWNER_ID],
        timestamp: streamStarted ? streamCreatedAt : Date.now(),
        taskId,
        decision: {
          kind: 'decision', workflowId, taskId, agentId: agent.id,
          question: decision.request.question, options: decision.request.options
        }
      })
      return
    }

    // 权限审批：approve 档位写文件前先请群主批准，暂存待落盘内容
    if (permission === 'approve' && files.length) {
      const messageId = streamStarted ? streamMsgId : makeId('msg')
      const question = `「${agent.name}」准备写入 ${files.length} 个文件：${files.map((f) => safeName(f.name)).join('、')}。是否允许？`
      const options = ['允许写入', '拒绝写入', '再问一次']
      const gate: PendingGate = {
        sessionId, workflowId, taskId, agentId: agent.id, messageId,
        kind: 'approval', question, options,
        files, text, isolate: parallel
      }
      setPendingGate(cfg, gate)
      patchTask(cfg, sessionId, workflowId, taskId, { status: 'blocked' })
      setAgentStatus(agent.id, 'idle')
      finalizeGateMessage({
        id: messageId,
        sessionId,
        senderId: agent.id,
        senderName: agent.name,
        avatar: agent.avatar,
        content: question,
        kind: 'approval',
        mentions: [OWNER_ID],
        timestamp: streamStarted ? streamCreatedAt : Date.now(),
        taskId,
        decision: { kind: 'approval', workflowId, taskId, agentId: agent.id, question, options }
      })
      return
    }

    // 落盘（并行产出任务写进 artifacts/<taskId>/，避免同名互相覆盖）
    const written = writeFiles(cfg, sessionId, files, parallel ? taskId : undefined)

    patchTask(cfg, sessionId, workflowId, taskId, {
      status: 'done',
      result: text,
      report: report ?? undefined,
      artifacts: written,
      finishedAt: Date.now()
    })
    setAgentStatus(agent.id, 'idle')
    if (streamStarted) {
      const finalContent = text || (written.length ? '（无文字说明，产物已生成）' : '（已完成，无文字说明）')
      appendMessage(cfg, sessionId, {
        id: streamMsgId,
        sessionId,
        senderId: agent.id,
        senderName: agent.name,
        avatar: agent.avatar,
        content: finalContent,
        kind: 'text',
        mentions: [],
        timestamp: streamCreatedAt,
        taskId,
        report: report ?? undefined
      })
      emit('message:update', {
        sessionId,
        messageId: streamMsgId,
        patch: { content: finalContent, report: report ?? undefined }
      })
      if (written.length) {
        pushMessage(cfg, {
          id: makeId('msg'),
          sessionId,
          senderId: agent.id,
          senderName: agent.name,
          avatar: agent.avatar,
          content: `产物已落盘：${written.join('、')}`,
          kind: 'artifact',
          mentions: [],
          timestamp: Date.now(),
          taskId
        })
      }
    } else {
      finishTaskBroadcast(cfg, sessionId, agent, taskId, text, written, report)
    }
  } catch (e) {
    if (isAbortError(e, signal)) {
      if (streamStarted) {
        const stoppedContent = `${lastPreview}\n\n（已由群主终止）`
        appendMessage(cfg, sessionId, {
          id: streamMsgId,
          sessionId,
          senderId: agent.id,
          senderName: agent.name,
          avatar: agent.avatar,
          content: stoppedContent,
          kind: 'text',
          mentions: [],
          timestamp: streamCreatedAt,
          taskId
        })
        emit('message:update', {
          sessionId,
          messageId: streamMsgId,
          patch: { content: stoppedContent }
        })
      }
      patchTask(cfg, sessionId, workflowId, taskId, { status: 'skipped', result: '已由群主终止', finishedAt: Date.now() })
      return
    }
    const msg = e instanceof Error ? e.message : String(e)
    if (streamStarted) {
      const errContent = `${lastPreview}\n\n（执行出错：${msg}）`
      appendMessage(cfg, sessionId, {
        id: streamMsgId,
        sessionId,
        senderId: agent.id,
        senderName: agent.name,
        avatar: agent.avatar,
        content: errContent,
        kind: 'text',
        mentions: [],
        timestamp: streamCreatedAt,
        taskId
      })
      emit('message:update', {
        sessionId,
        messageId: streamMsgId,
        patch: { content: errContent }
      })
    }
    patchTask(cfg, sessionId, workflowId, taskId, {
      status: 'error',
      result: msg,
      report: { outcome: 'failed', did: '', found: '', remaining: msg },
      finishedAt: Date.now()
    })
    setAgentStatus(agent.id, 'error')
    systemMessage(cfg, sessionId, `${agent.name} 执行失败：${msg}`)
    log(`runTask ${taskId} error: ${msg}`, 'error')
  }
}

/** 点决策/审批卡片回答：按 sessionId:taskId 精确匹配门禁，避免并行时答到上一个 */
export async function answerDecision(
  cfg: AppConfig,
  sessionId: string,
  taskId: string,
  answer: string
): Promise<void> {
  const gate = getPendingGate(cfg, sessionId, taskId)
  if (!gate) {
    systemMessage(cfg, sessionId, '该决策已处理或已失效，请查看最新卡片')
    return
  }
  // 卡片回答同样在群里显示群主的选择
  pushMessage(cfg, {
    id: makeId('msg'),
    sessionId,
    senderId: OWNER_ID,
    senderName: '你',
    avatar: '👤',
    content: answer,
    kind: 'text',
    mentions: [],
    timestamp: Date.now()
  })
  await answerGate(cfg, gate, answer)
}

type ApprovalVerdict = 'allow' | 'reject' | 'ask-again'

/** 审批三态判定：只有明确允许/拒绝才放行，含糊表述一律先反问 */
function classifyApproval(text: string): ApprovalVerdict {
  const t = text.trim().toLowerCase()
  if (!t) return 'ask-again'
  // 明确拒绝（优先判断，避免「可以但不写」之类被当成允许）
  if (
    /^(拒绝|拒绝写入|不允许|不批准|不写|不要写|别写|不要|取消|否|不|no|reject|deny)[!！。.,，\s]*$/.test(t) ||
    /^(不|别|不要)(允许|批准|写|能|行)/.test(t)
  ) return 'reject'
  // 明确允许：整句只允许出现允许词与标点，避免「可以先不写」蒙混过关
  if (
    /^(允许|允许写入|同意|批准|可以|可以写|写吧|写入|确认|好的|好|行|ok|okay|yes|approve|allow)[!！。.,，\s]*$/.test(t)
  ) return 'allow'
  return 'ask-again'
}

/** 群主回答决策/审批后：解锁任务并继续推进工作流 */
async function answerGate(cfg: AppConfig, gate: PendingGate, answer: string): Promise<void> {
  const agent = getAgent(cfg, gate.agentId)
  const answerTrim = answer.trim()

  // 审批门禁三态判定：含糊回答先反问，不解锁、不标记卡片已回答
  if (gate.kind === 'approval') {
    const verdict = classifyApproval(answerTrim)
    if (verdict === 'ask-again') {
      systemMessage(
        cfg,
        gate.sessionId,
        '没太确定你是允许还是拒绝写入，请点选「允许写入 / 拒绝写入 / 再问一次」，或直接回复「允许」「拒绝」。'
      )
      return
    }

    deletePendingGate(cfg, gate.sessionId, gate.taskId)
    updateMessage(cfg, gate.sessionId, gate.messageId, {
      decision: {
        kind: gate.kind,
        workflowId: gate.workflowId,
        taskId: gate.taskId,
        agentId: gate.agentId,
        question: gate.question,
        options: gate.options,
        resolved: true,
        answer: answerTrim
      }
    })

    if (verdict === 'allow') {
      const written = writeFiles(cfg, gate.sessionId, gate.files ?? [], gate.isolate ? gate.taskId : undefined)
      patchTask(cfg, gate.sessionId, gate.workflowId, gate.taskId, {
        status: 'done',
        result: gate.text,
        report: parseOutcome(gate.text ?? '').outcome ?? undefined,
        artifacts: written,
        decisionNote: `群主批准写入：${answerTrim}`,
        finishedAt: Date.now()
      })
      if (agent) finishTaskBroadcast(cfg, gate.sessionId, agent, gate.taskId, gate.text ?? '', written, parseOutcome(gate.text ?? '').outcome)
    } else {
      patchTask(cfg, gate.sessionId, gate.workflowId, gate.taskId, {
        status: 'done',
        result: gate.text || '群主拒绝写入文件',
        artifacts: [],
        decisionNote: `群主拒绝写入：${answerTrim}`,
        finishedAt: Date.now()
      })
      systemMessage(cfg, gate.sessionId, `群主已拒绝${agent ? `「${agent.name}」` : ''}写入文件，任务按纯文字完成`)
    }
    if (agent) setAgentStatus(agent.id, 'idle')
  } else {
    // 决策门禁：把群主回答写进任务上下文，重新执行
    deletePendingGate(cfg, gate.sessionId, gate.taskId)
    updateMessage(cfg, gate.sessionId, gate.messageId, {
      decision: {
        kind: gate.kind,
        workflowId: gate.workflowId,
        taskId: gate.taskId,
        agentId: gate.agentId,
        question: gate.question,
        options: gate.options,
        resolved: true,
        answer: answerTrim
      }
    })
    patchTask(cfg, gate.sessionId, gate.workflowId, gate.taskId, {
      status: 'pending',
      decisionNote: `你此前询问：「${gate.question}」\n群主回答：${answerTrim}\n请据此继续完成本任务。`
    })
  }

  const controller = beginGen(gate.sessionId)
  try {
    if (!controller.signal.aborted) {
      await executeWorkflow(cfg, gate.sessionId, gate.workflowId, controller.signal)
    }
  } finally {
    endGen(gate.sessionId, controller)
  }
}

/** 任务完成后的群里播报（发言 + 产物落盘提示） */
function finishTaskBroadcast(
  cfg: AppConfig,
  sessionId: string,
  agent: Agent,
  taskId: string,
  text: string,
  written: string[],
  report: TaskOutcome | null
): void {
  pushMessage(cfg, {
    id: makeId('msg'),
    sessionId,
    senderId: agent.id,
    senderName: agent.name,
    avatar: agent.avatar,
    content: text || (written.length ? '（无文字说明，产物已生成）' : '（已完成，无文字说明）'),
    kind: 'text',
    mentions: [],
    timestamp: Date.now(),
    taskId,
    report: report ?? undefined
  })

  if (written.length) {
    pushMessage(cfg, {
      id: makeId('msg'),
      sessionId,
      senderId: agent.id,
      senderName: agent.name,
      avatar: agent.avatar,
      content: `产物已落盘：${written.join('、')}`,
      kind: 'artifact',
      mentions: [],
      timestamp: Date.now(),
      taskId
    })
  }
}

/** 落盘文件，isolatePrefix 存在时写进 artifacts/<isolatePrefix>/ 子目录 */
function writeFiles(cfg: AppConfig, sessionId: string, files: ParsedFile[], isolatePrefix?: string): string[] {
  const base = artifactsDir(cfg, sessionId)
  const written: string[] = []
  for (const f of files) {
    const name = safeName(f.name)
    if (!name) continue
    const rel = isolatePrefix ? `${safeName(isolatePrefix)}/${name}` : name
    const full = join(base, rel)
    if (!isSubPath(base, full)) continue
    mkdirSync(dirname(full), { recursive: true })
    writeFileSync(full, f.content, 'utf-8')
    written.push(rel)
  }
  return written
}

/** 从 AI 回复中提取中途决策请求：<<<DECISION:问题>>>选项1|选项2<<<ENDDEC>>> */
function parseDecision(text: string): { text: string; request: { question: string; options: string[] } | null } {
  const re = /<<<DECISION:([^\n>]+)>>>\s*([\s\S]*?)\s*<<<ENDDEC>>>/
  const m = re.exec(text)
  if (!m) return { text, request: null }
  const question = m[1]!.trim()
  const options = m[2]!
    .split(/[|\n]/)
    .map((s) => s.replace(/^\s*[-*\d.、)]\s*/, '').trim())
    .filter(Boolean)
  return {
    text: text.replace(re, '').trim(),
    request: { question, options: options.length ? options : ['按你建议的方案', '换一种方案'] }
  }
}

/** 从 AI 回复中提取结构化完成汇报：<<<OUTCOME>>>{...}<<<ENDOUTCOME>>> */
function parseOutcome(text: string): { text: string; outcome: TaskOutcome | null } {
  const re = /<<<OUTCOME>>>\s*([\s\S]*?)\s*<<<ENDOUTCOME>>>/
  const m = re.exec(text)
  if (!m) return { text, outcome: null }
  const clean = text.replace(re, '').trim()
  try {
    const obj = JSON.parse(m[1]!.trim()) as Partial<TaskOutcome>
    return {
      text: clean,
      outcome: {
        outcome: obj.outcome === 'failed' ? 'failed' : 'succeeded',
        did: String(obj.did ?? ''),
        found: String(obj.found ?? ''),
        remaining: String(obj.remaining ?? '')
      }
    }
  } catch {
    return { text: clean, outcome: null }
  }
}

function patchTask(
  cfg: AppConfig,
  sessionId: string,
  workflowId: string,
  taskId: string,
  patch: Partial<WorkflowTask>
): void {
  const workflows = loadWorkflows(cfg, sessionId)
  const wf = workflows.find((w) => w.id === workflowId)
  const task = wf?.tasks.find((t) => t.id === taskId)
  if (!wf || !task) return
  Object.assign(task, patch)
  saveWorkflows(cfg, sessionId, workflows)
  pushTask(cfg, sessionId, workflowId, taskId, patch)
}

/** 注入每个 AI 的跨会话记忆（SOUL.md 人设 / MEMORY.md 长期记忆） */
function buildMemoryBlock(agent: Agent): string {
  ensureAgentSoul(agent.id, agent.role)
  const soul = readAgentMemory(agent.id, 'SOUL').trim()
  const memory = readAgentMemory(agent.id, 'MEMORY').trim()
  const parts: string[] = []
  if (soul) parts.push(`【你的身份设定 / SOUL】\n${soul.slice(0, 2000)}`)
  if (memory) parts.push(`【你跨会话记住的事 / MEMORY】\n${memory.slice(0, 3000)}`)
  return parts.length ? `\n\n${parts.join('\n\n')}` : ''
}

const TEXT_RESOURCE_EXTS = new Set([
  '.md', '.txt', '.json', '.js', '.ts', '.mjs', '.cjs', '.jsx', '.tsx',
  '.vue', '.html', '.htm', '.css', '.scss', '.less', '.csv', '.yaml',
  '.yml', '.xml', '.sql', '.py', '.java', '.go', '.rs', '.sh', '.bat',
  '.ps1', '.ini', '.toml', '.env', '.log', '.svg'
])

/** 安全读取资源库中的文本文件内容（跳过二进制与超限部分，防止路径穿越） */
function buildResourceContext(dir: string, label: string, maxPerFile = 2500, maxTotal = 6000): string {
  const names = listDirFiles(dir)
  if (!names.length) return `${label}：（空）`
  let used = 0
  const entries: string[] = []
  const skipped: string[] = []
  for (const name of names) {
    const full = join(dir, name)
    if (!isSubPath(dir, full)) continue
    let st
    try { st = statSync(full) } catch { continue }
    if (!st.isFile()) {
      skipped.push(`${name}/`)
      continue
    }
    const ext = extname(name).toLowerCase()
    if (!TEXT_RESOURCE_EXTS.has(ext) && ext !== '') {
      skipped.push(`${name}（非文本）`)
      continue
    }
    if (used >= maxTotal) {
      skipped.push(`${name}（超出总字数上限）`)
      continue
    }
    try {
      const raw = readFileSync(full, 'utf-8')
      if (raw.includes('\u0000')) {
        skipped.push(`${name}（二进制）`)
        continue
      }
      const allow = Math.min(maxPerFile, maxTotal - used)
      const snippet = raw.length > allow ? `${raw.slice(0, allow)}\n…（内容已截断）` : raw
      used += snippet.length
      entries.push(`--- ${name} ---\n${snippet}`)
    } catch {
      skipped.push(`${name}（读取失败）`)
    }
  }
  const head = `${label}（共 ${names.length} 项：${names.join('、')}）`
  const parts = [head]
  if (entries.length) parts.push(entries.join('\n\n'))
  if (skipped.length) parts.push(`（未内联：${skipped.join('、')}）`)
  return parts.join('\n')
}

function buildWorkerSystemPrompt(
  cfg: AppConfig,
  sessionId: string,
  agent: Agent,
  chatOnly: boolean,
  permission: PermissionMode
): string {
  const memory = buildMemoryBlock(agent)
  // 纯对话任务：不注入产物协议与资源库，避免模型把「打招呼」脑补成写代码/生成文件
  if (chatOnly) {
    return `你是群聊里的 AI 成员「${agent.name}」（背景设定：${agent.role}）。${memory}

现在这是一次纯群聊互动，不是产出文件的任务，也不需要套用岗位背景去交付任何规格、代码或文档。
规则：
- 直接用自然、简短的口吻在群里回复，像真人聊天一样。
- 严禁生成任何文件、代码、文档、测试用例或规格说明。
- 严禁输出 <<<FILE:...>>> 或 <<<END>>> 这类标记。
- 不要声称"文件已整理完毕""接下来发送到群聊"之类的话，你只是在群里说话。
- 严格按本次指令的内容回复，不要擅自扩大范围。`
  }

  const artifacts = listArtifacts(cfg, sessionId)
  const sharedCtx = buildResourceContext(sharedDir(cfg, sessionId), '当前共享资源库')
  const privCtx = buildResourceContext(privateDir(cfg, sessionId, agent.id), '你的私有库')

  const permNote = permission === 'read'
    ? '\n- 权限档位【只读】：你只能读取资料、用文字发言，禁止产出任何文件，也不要输出 <<<FILE:...>>> 标记。'
    : permission === 'approve'
      ? '\n- 权限档位【写前批准】：你可以产出文件，但群主批准后才真正落盘；请照常按格式给出文件的完整内容。'
      : ''

  // 决策与结构化汇报协议：只读档位不产出文件，也不需要这两段协议
  const gateProtocol = permission === 'read' ? '' : `
- 中途若遇到需要群主拍板的关键选择（方案分歧、口径不确定、不可逆操作），不要自行假设，输出下面这段后本轮暂停，等群主回答后系统会带着答案让你继续：
<<<DECISION:要请群主拍板的问题>>>
选项一|选项二|选项三
<<<ENDDEC>>>
- 任务结束前，在回复末尾附一段结构化汇报（系统记录用，不会直接显示给群主）：
<<<OUTCOME>>>
{"outcome":"succeeded","did":"做了什么","found":"发现了什么","remaining":"还剩什么"}
<<<ENDOUTCOME>>>
  失败时 outcome 填 "failed"；三项都要如实填写，没有就填空字符串。`

  return `你是群聊里的 AI 成员「${agent.name}」。
你的职责：${agent.role}${memory}

你在群里发言，同时可以产出文件。要写文件时，用下面的格式输出（每个文件一段，结束标记独占一行）：

<<<FILE:文件名.ext>>>
文件内容
<<<END>>>

规则：
- 文件名必须是安全的英文/拼音文件名，含扩展名，如 report.md、login.html。
- 可以有多个文件段落；不需要写文件时就不写这些标记。
- 在文件段落之外，用简短文字向群里说明你做了什么（这段文字会显示成群消息）。
- 不要声称写了文件却不给标记；要写就必须给完整内容。
- 认真完成指令，产物要能直接用。${permNote}${gateProtocol}

${sharedCtx}

${privCtx}

已有产物：${artifacts.length ? artifacts.join('、') : '（空）'}`
}

function buildTaskPrompt(cfg: AppConfig, sessionId: string, wf: Workflow, task: WorkflowTask): string {
  const deps = task.deps
    .map((d) => {
      const dep = wf.tasks.find((t) => t.id === d)
      if (!dep) return ''
      const files = dep.artifacts.length
        ? `\n产物文件：${dep.artifacts.map((a) => `${a}（内容：${safeReadArtifact(cfg, sessionId, a).slice(0, 4000)}）`).join('\n')}`
        : ''
      return `【前置任务：${dep.title}】\n${dep.result ?? ''}${files}`
    })
    .filter(Boolean)
    .join('\n\n')

  const tail = task.chatOnly
    ? '请直接在群里用简短文字回复，不要生成任何文件或代码。'
    : '请开始工作，完成后按格式给出产物与结构化汇报。'

  return `## 本次任务：${task.title}

## 具体要求
${task.instruction}

${task.outputHint ? `## 期望产物文件名\n${task.outputHint}\n` : ''}

${task.decisionNote ? `## 群主对中途决策的回答\n${task.decisionNote}\n` : ''}

${deps ? `## 其他 AI 已经完成的工作（供你参考/衔接）\n${deps}` : ''}

${tail}`
}

function safeReadArtifact(cfg: AppConfig, sessionId: string, rel: string): string {
  try {
    const base = artifactsDir(cfg, sessionId)
    const full = join(base, rel)
    if (!isSubPath(base, full)) return ''
    return readFileSync(full, 'utf-8')
  } catch {
    return ''
  }
}

/** 流式预览时隐藏协议标记段落，避免群聊气泡闪现原始 <<<FILE: / <<<DECISION: / <<<OUTCOME>>> */
function stripStreamingProtocols(raw: string): string {
  const markers = ['<<<FILE:', '<<<DECISION:', '<<<OUTCOME>>>']
  let cut = raw.length
  let hitFile = false
  for (const m of markers) {
    const idx = raw.indexOf(m)
    if (idx !== -1 && idx < cut) {
      cut = idx
      hitFile = m === '<<<FILE:'
    }
  }
  const visible = raw.slice(0, cut).trim()
  if (visible) return visible
  return hitFile ? '（正在生成文件…）' : ''
}

interface ParsedFile { name: string; content: string }

/**
 * 解析 AI 输出的产物段落：
 * - 优先匹配独占一行的 <<<END>>> / <<<ENDFILE>>>，避免代码字符串里内嵌的 <<<END>>> 提前截断
 * - 若有多个候选结束行，优先选紧接下一协议标记或文本末尾的边界
 * - 同时兼容紧凑的单行形式 <<<FILE:a.txt>>>content<<<END>>>
 */
function parseArtifacts(reply: string): { text: string; files: ParsedFile[] } {
  const files: ParsedFile[] = []
  const textParts: string[] = []
  const startRe = /<<<FILE:([^\n>]+)>>>/g
  let cursor = 0

  while (cursor < reply.length) {
    startRe.lastIndex = cursor
    const sm = startRe.exec(reply)
    if (!sm) {
      textParts.push(reply.slice(cursor))
      break
    }

    const headerStart = sm.index
    const bodyStart = sm.index + sm[0].length
    const name = sm[1]!.trim()

    // 在下一段 <<<FILE: 之前搜索结束标记
    const nextFileIdx = reply.indexOf('<<<FILE:', bodyStart)
    const searchLimit = nextFileIdx === -1 ? reply.length : nextFileIdx
    const segment = reply.slice(bodyStart, searchLimit)

    // 查找所有独占一行的结束标记
    const lineEndRe = /(?:^|\r?\n)[ \t]*<<<END(?:FILE)?>>>[ \t]*(?=\r?\n|$)/g
    let chosen: { start: number; end: number } | null = null
    let lastStandalone: { start: number; end: number } | null = null
    let lm: RegExpExecArray | null
    while ((lm = lineEndRe.exec(segment)) !== null) {
      const mStart = lm.index
      const mEnd = lm.index + lm[0].length
      lastStandalone = { start: mStart, end: mEnd }
      const after = segment.slice(mEnd).trimStart()
      if (
        after === '' ||
        after.startsWith('<<<DECISION:') ||
        after.startsWith('<<<OUTCOME>>>') ||
        after.startsWith('<<<FILE:')
      ) {
        chosen = lastStandalone
        break
      }
    }
    if (!chosen) chosen = lastStandalone

    if (chosen) {
      textParts.push(reply.slice(cursor, headerStart))
      const rawContent = segment.slice(0, chosen.start).replace(/^\r?\n/, '').replace(/\r?\n$/, '')
      files.push({ name, content: rawContent })
      cursor = bodyStart + chosen.end
      continue
    }

    // 兜底：兼容紧凑单行 <<<FILE:a.ext>>>内容<<<END>>>
    const inlineEnd = segment.search(/<<<END(?:FILE)?>>>/)
    if (inlineEnd !== -1) {
      const endMatch = segment.slice(inlineEnd).match(/^<<<END(?:FILE)?>>>/)!
      textParts.push(reply.slice(cursor, headerStart))
      files.push({ name, content: segment.slice(0, inlineEnd).trim() })
      cursor = bodyStart + inlineEnd + endMatch[0].length
      continue
    }

    // 没有找到结束标记：原样保留，避免吞掉后续正文
    textParts.push(reply.slice(cursor, bodyStart))
    cursor = bodyStart
  }

  return { text: textParts.join('').trim(), files }
}

function listDirFiles(dir: string): string[] {
  if (!existsSync(dir)) return []
  return readdirSync(dir).filter((n) => n !== '.gitkeep')
}

/** 手动改任务：转派 / 改指令 / 删除 / 改标题 */
export function editTask(
  cfg: AppConfig,
  sessionId: string,
  workflowId: string,
  taskId: string,
  patch: Partial<WorkflowTask>
): boolean {
  const workflows = loadWorkflows(cfg, sessionId)
  const wf = workflows.find((w) => w.id === workflowId)
  if (!wf) return false
  const task = wf.tasks.find((t) => t.id === taskId)
  if (!task) return false
  Object.assign(task, patch)
  saveWorkflows(cfg, sessionId, workflows)
  emit('task:update', { sessionId, workflowId, taskId, patch })
  return true
}

/** 手动重跑某个任务（群主的裁量权） */
export async function rerunTask(
  cfg: AppConfig,
  sessionId: string,
  workflowId: string,
  taskId: string
): Promise<void> {
  const workflows = loadWorkflows(cfg, sessionId)
  const wf = workflows.find((w) => w.id === workflowId)
  const task = wf?.tasks.find((t) => t.id === taskId)
  if (!wf || !task) return
  deletePendingGate(cfg, sessionId, taskId)
  patchTask(cfg, sessionId, workflowId, taskId, { status: 'pending' })
  const controller = beginGen(sessionId)
  try {
    await executeWorkflow(cfg, sessionId, workflowId, controller.signal)
  } finally {
    endGen(sessionId, controller)
  }
}

/** 直接指派模式：不经过管家，建一个单任务工作流 */
/** 直接指派模式下，用关键词粗判是否为纯对话（不产出文件） */
function isChatOnlyInstruction(text: string): boolean {
  const chat = /打招呼|问好|你好|大家好|各位好|聊一聊|聊聊|闲聊|打个招呼|自我介绍|介绍一下自己|早上好|晚上好|嗨|hello|hi\b|在吗|谢谢|辛苦了|发表(一下)?(看法|观点)|说说(你的)?(看法|想法)/i.test(text)
  const produce = /写(一个|一份|段|代码|文件|文档|脚本|页面|测试)?|生成|制作|产出|保存|导出|建(一个|立)|整理成|做成|输出(一份|一个|为)|报告|清单|规格|需求文档|代码|文件|\.md|\.html|\.py|\.js|\.ts/i.test(text)
  return chat && !produce
}

async function runDirectTask(
  cfg: AppConfig,
  sessionId: string,
  instruction: string,
  agents: Agent[],
  signal?: AbortSignal
): Promise<void> {
  const chatOnly = isChatOnlyInstruction(instruction)
  const title = instruction.slice(0, 30)
  const tasks: WorkflowTask[] = agents.map((agent, i) => ({
    id: makeId(`t${i + 1}`),
    title,
    assigneeId: agent.id,
    deps: [],
    status: 'pending',
    instruction,
    chatOnly,
    artifacts: []
  }))
  const workflow: Workflow = {
    id: makeId('wf'),
    sessionId,
    goal: instruction,
    tasks,
    status: 'running',
    createdAt: Date.now()
  }
  const workflows = loadWorkflows(cfg, sessionId)
  workflows.unshift(workflow)
  saveWorkflows(cfg, sessionId, workflows)
  emit('workflow:new', workflow)
  systemMessage(cfg, sessionId, `已直接指派给 ${agents.map((a) => a.name).join('、')}`)
  if (!signal?.aborted) {
    await executeWorkflow(cfg, sessionId, workflow.id, signal)
  }
}
