<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted } from 'vue'
import type { AppConfig, Message, SessionData, SessionMeta, Workflow, WorkflowTask, Agent, Provider } from '../../shared/types'
import MemberPanel from './components/MemberPanel.vue'
import ChatPanel from './components/ChatPanel.vue'
import WorkbenchPanel from './components/WorkbenchPanel.vue'
import HistoryDrawer from './components/HistoryDrawer.vue'
import SettingsModal from './components/SettingsModal.vue'

const api = window.api

const config = ref<AppConfig>({
  providers: [],
  agents: [],
  sessionsDir: 'sessions',
  theme: 'dark',
  backgroundImage: '',
  backgroundFit: 'contain'
})
const sessions = ref<SessionMeta[]>([])
const activeSessionId = ref('')
const messages = ref<Message[]>([])
const workflows = ref<Workflow[]>([])
const artifacts = ref<string[]>([])
const agentStatus = ref<Record<string, string>>({})
const showSettings = ref(false)
const settingsTab = ref('api')
const focusAgentId = ref<string | null>(null)
const testing = ref<string | null>(null)
const toast = ref('')
const editingTask = ref<{ workflowId: string; taskId: string } | null>(null)
const bgDataUrl = ref<string | null>(null)
const generating = ref(false)
const workbenchOpen = ref(false)
const historyOpen = ref(false)
const historyPinned = ref(false)
let histTimer: ReturnType<typeof setTimeout> | null = null
function openHistory() {
  if (histTimer) clearTimeout(histTimer)
  historyOpen.value = true
}
function scheduleCloseHistory() {
  if (historyPinned.value) return
  if (histTimer) clearTimeout(histTimer)
  histTimer = setTimeout(() => { historyOpen.value = false }, 280)
}
function toggleHistorySearch() {
  if (historyPinned.value && historyOpen.value) {
    historyPinned.value = false
    historyOpen.value = false
    return
  }
  if (histTimer) clearTimeout(histTimer)
  historyPinned.value = true
  historyOpen.value = true
}
function closeHistory() {
  if (histTimer) clearTimeout(histTimer)
  historyPinned.value = false
  historyOpen.value = false
}
function jumpToMessage(id: string) {
  const el = document.getElementById('msg-' + id)
  if (el) {
    el.scrollIntoView({ behavior: 'smooth', block: 'center' })
    el.classList.add('flash')
    setTimeout(() => el.classList.remove('flash'), 1200)
  }
}

function applyTheme() {
  document.documentElement.setAttribute('data-theme', config.value.theme || 'dark')
  document.body.style.backgroundImage = bgDataUrl.value ? `url("${bgDataUrl.value}")` : ''
  document.body.classList.toggle('has-bg', !!bgDataUrl.value)
  document.body.setAttribute('data-bg-fit', config.value.backgroundFit || 'contain')
}

function openSettings(tab = 'api', agentId: string | null = null) {
  settingsTab.value = tab
  focusAgentId.value = agentId
  showSettings.value = true
}

function closeSettings() {
  showSettings.value = false
  focusAgentId.value = null
}

const providerNames = computed<Record<string, string>>(() => {
  const m: Record<string, string> = {}
  for (const p of config.value.providers) m[p.id] = p.name
  return m
})

const activeTitle = computed(() => sessions.value.find((s) => s.id === activeSessionId.value)?.title || '')

let toastTimer: ReturnType<typeof setTimeout> | null = null
function showToast(text: string) {
  toast.value = text
  if (toastTimer) clearTimeout(toastTimer)
  toastTimer = setTimeout(() => { toast.value = '' }, 2600)
}

async function refreshSessions() {
  sessions.value = await api.session.list()
}

async function selectSession(id: string) {
  activeSessionId.value = id
  const [data, list, active] = await Promise.all([
    api.session.get(id),
    api.artifact.list(id),
    api.chat.isGenerating(id)
  ])
  if (activeSessionId.value !== id) return
  if (data) {
    messages.value = data.messages
    workflows.value = data.workflows
  }
  artifacts.value = list
  generating.value = active
}

async function newSession() {
  const title = `会话 ${new Date().toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}`
  const data = await api.session.create(title)
  await refreshSessions()
  await selectSession(data.meta.id)
}

async function sendMessage(content: string, mentions: string[], mode: 'manager' | 'direct') {
  if (!activeSessionId.value) {
    showToast('请先新建一个会话')
    return
  }
  try {
    await api.chat.send(activeSessionId.value, content, mentions, mode)
  } catch (e) {
    showToast('发送失败：' + (e instanceof Error ? e.message : String(e)))
  }
}

async function renameSession(title: string) {
  if (!activeSessionId.value) return
  await api.session.rename(activeSessionId.value, title)
  const s = sessions.value.find((x) => x.id === activeSessionId.value)
  if (s) s.title = title
  showToast('会话已重命名')
}

async function answerDecision(taskId: string, answer: string) {
  if (!activeSessionId.value) return
  try {
    await api.decision.answer(activeSessionId.value, taskId, answer)
  } catch (e) {
    showToast('回答失败：' + (e instanceof Error ? e.message : String(e)))
  }
}

async function abortGeneration() {
  if (!activeSessionId.value) return
  await api.chat.abort(activeSessionId.value)
  generating.value = false
  showToast('已终止生成')
}

async function openArtifact(rel: string) {
  await api.artifact.open(activeSessionId.value, rel)
}

async function openArtifacts() {
  await api.session.openArtifacts(activeSessionId.value)
}

async function openShared() {
  if (!activeSessionId.value) return
  await api.session.openShared(activeSessionId.value)
}

async function openPrivate(agentId: string) {
  if (!activeSessionId.value) return
  await api.session.openPrivate(activeSessionId.value, agentId)
}

async function editTask(workflowId: string, taskId: string, patch: Partial<WorkflowTask>) {
  await api.task.edit(activeSessionId.value, workflowId, taskId, patch)
  const wf = workflows.value.find((w) => w.id === workflowId)
  const t = wf?.tasks.find((x) => x.id === taskId)
  if (wf && t) Object.assign(t, patch)
  showToast('任务已更新')
}

async function rerunTask(workflowId: string, taskId: string) {
  await api.task.rerun(activeSessionId.value, workflowId, taskId)
  showToast('已重新排队执行')
}

function openTask(workflowId: string, taskId: string) {
  editingTask.value = { workflowId, taskId }
  workbenchOpen.value = true
  showToast('任务详情已在右侧展开')
}

async function saveSettings(cfg: AppConfig) {
  // 主题与背景图是即时生效并落盘的，这里以当前值为准，避免弹窗打开时的旧 draft 覆盖
  cfg.theme = config.value.theme
  cfg.backgroundImage = config.value.backgroundImage
  cfg.backgroundFit = config.value.backgroundFit
  await api.config.save(cfg)
  config.value = cfg
  applyTheme()
  closeSettings()
  showToast('设置已保存')
}

async function setTheme(theme: 'dark' | 'light') {
  config.value.theme = theme
  applyTheme()
  await api.config.save(JSON.parse(JSON.stringify(config.value)))
}

async function setBackgroundFit(fit: 'cover' | 'contain' | 'fill') {
  config.value.backgroundFit = fit
  applyTheme()
  await api.config.save(JSON.parse(JSON.stringify(config.value)))
}

async function deleteSession(id: string) {
  await api.session.delete(id)
  await refreshSessions()
  if (activeSessionId.value === id) {
    if (sessions.value.length) await selectSession(sessions.value[0]!.id)
    else await newSession()
  }
  showToast('会话已删除')
}

async function deleteAgent(id: string) {
  const target = config.value.agents.find((a) => a.id === id)
  if (!target) return
  if (config.value.agents.length <= 1) {
    showToast('至少保留一个 AI 成员')
    return
  }
  if (!window.confirm(`确定删除 AI 成员「${target.name}」吗？`)) return
  const agents = config.value.agents.filter((a) => a.id !== id)
  // 管家被删则自动把第一个设为管家
  if (target.isManager && !agents.some((a) => a.isManager) && agents.length) {
    agents[0]!.isManager = true
  }
  const next = JSON.parse(JSON.stringify(config.value)) as AppConfig
  next.agents = agents
  await api.config.save(next)
  config.value = next
  showToast(`已删除「${target.name}」`)
}

async function onPickBackground() {
  const res = await api.appearance.pickBackground()
  if (res) {
    bgDataUrl.value = res.dataUrl
    config.value.backgroundImage = res.name
    applyTheme()
    showToast('背景图已更新')
  }
}

async function onClearBackground() {
  bgDataUrl.value = null
  config.value.backgroundImage = ''
  await api.config.save(JSON.parse(JSON.stringify(config.value)))
  applyTheme()
  showToast('已清除背景图')
}

async function testProvider(p: Provider) {
  if (!p.baseURL.trim()) {
    showToast('请先填写 Base URL')
    return
  }
  if (p.preset !== 'ollama' && !p.apiKey.trim()) {
    showToast('请先填写 API Key')
    return
  }
  testing.value = p.id
  showToast('正在测试连接…')
  try {
    // 必须传纯对象：Vue 响应式 Proxy 无法被 Electron IPC 结构化克隆
    const plain = JSON.parse(JSON.stringify(p)) as Provider
    const r = await api.provider.test(plain)
    showToast(r.ok ? `连接成功：${r.message}` : `连接失败：${r.message}`)
  } catch (e) {
    showToast('测试失败：' + (e instanceof Error ? e.message : String(e)))
  } finally {
    testing.value = null
  }
}

async function refreshArtifacts(sessionId = activeSessionId.value) {
  if (!sessionId) return
  const list = await api.artifact.list(sessionId)
  if (sessionId === activeSessionId.value) artifacts.value = list
}

const unsubs: Array<() => void> = []

function setupListeners() {
  unsubs.push(
    api.on.message((msg) => {
      if (msg.sessionId !== activeSessionId.value) return
      messages.value.push(msg)
      if (msg.kind === 'artifact') void refreshArtifacts(msg.sessionId)
    }),
    api.on.messageUpdate(({ sessionId, messageId, patch }) => {
      if (sessionId !== activeSessionId.value) return
      const m = messages.value.find((x) => x.id === messageId)
      if (m) Object.assign(m, patch)
    }),
    api.on.taskUpdate(({ sessionId, workflowId, taskId, patch }) => {
      if (sessionId !== activeSessionId.value) return
      const wf = workflows.value.find((x) => x.id === workflowId)
      if (wf) {
        const t = wf.tasks.find((x) => x.id === taskId)
        if (t) Object.assign(t, patch)
      }
    }),
    api.on.workflowNew((wf) => {
      if (wf.sessionId !== activeSessionId.value) return
      workflows.value.unshift(wf)
    }),
    api.on.workflowUpdate(({ sessionId, workflowId, status }) => {
      if (sessionId !== activeSessionId.value) return
      const wf = workflows.value.find((x) => x.id === workflowId)
      if (wf) wf.status = status as Workflow['status']
      if (status === 'done' || status === 'error') void refreshArtifacts(sessionId)
    }),
    api.on.agentStatus(({ agentId, status }) => {
      agentStatus.value[agentId] = status
    }),
    api.on.log(({ level, text }) => {
      if (level === 'error') showToast(text.slice(0, 80))
    }),
    api.on.genState(({ sessionId, active }) => {
      if (sessionId === activeSessionId.value) generating.value = active
    }),
    api.on.sessionRenamed(({ sessionId, title }) => {
      const s = sessions.value.find((x) => x.id === sessionId)
      if (s) s.title = title
    }),
    api.on.openSettings((tab) => openSettings(tab || 'api'))
  )
}

onMounted(async () => {
  setupListeners()
  config.value = await api.config.get()
  bgDataUrl.value = await api.appearance.getBackground()
  applyTheme()
  await refreshSessions()
  if (sessions.value.length) {
    await selectSession(sessions.value[0]!.id)
  } else {
    await newSession()
  }
})

onUnmounted(() => {
  for (const off of unsubs.splice(0)) off()
})
</script>

<template>
  <div class="app-shell">
    <div class="main-grid" :class="{ 'wb-open': workbenchOpen }">
      <MemberPanel
        :sessions="sessions"
        :active-session-id="activeSessionId"
        :agents="config.agents"
        :agent-status="agentStatus"
        :provider-names="providerNames"
        @select-session="selectSession"
        @new-session="newSession"
        @delete-session="deleteSession"
        @open-folder="(id: string) => api.session.openFolder(id)"
        @open-settings="openSettings('appearance')"
        @edit-agent="(id: string) => openSettings('agents', id)"
        @delete-agent="deleteAgent"
      />
      <ChatPanel
        :session-id="activeSessionId"
        :title="activeTitle"
        :messages="messages"
        :agents="config.agents"
        :workflows="workflows"
        :generating="generating"
        :workbench-open="workbenchOpen"
        @send="sendMessage"
        @abort="abortGeneration"
        @open-task="openTask"
        @open-artifact="openArtifact"
        @answer-decision="answerDecision"
        @rename-session="renameSession"
        @open-search="toggleHistorySearch"
        @toggle-workbench="workbenchOpen = !workbenchOpen"
      />
      <WorkbenchPanel
        v-if="workbenchOpen"
        :workflows="workflows"
        :agents="config.agents"
        :messages="messages"
        :artifacts="artifacts"
        :session-id="activeSessionId"
        @edit-task="editTask"
        @rerun-task="rerunTask"
        @open-artifact="openArtifact"
        @open-artifacts="openArtifacts"
        @open-shared="openShared"
        @open-private="openPrivate"
      />
      <HistoryDrawer
        :messages="messages"
        :open="historyOpen"
        :pinned="historyPinned"
        @open="openHistory"
        @close="scheduleCloseHistory"
        @jump="jumpToMessage"
      />
    </div>

    <SettingsModal
      v-if="showSettings"
      :config="config"
      :testing="testing"
      :initial-tab="settingsTab"
      :focus-agent-id="focusAgentId"
      :bg-data-url="bgDataUrl"
      @close="closeSettings"
      @save="saveSettings"
      @test="testProvider"
      @set-theme="setTheme"
      @set-background-fit="setBackgroundFit"
      @pick-background="onPickBackground"
      @clear-background="onClearBackground"
    />

    <div v-if="toast" class="toast">{{ toast }}</div>
  </div>
</template>
