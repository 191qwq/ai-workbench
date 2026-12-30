<script setup lang="ts">
import { ref, nextTick, watch, onMounted, onUnmounted } from 'vue'
import type { Message, Agent, Workflow, DecisionPayload } from '../../../shared/types'
import { renderMarkdown } from '../utils/markdown'

const props = defineProps<{
  sessionId: string
  title: string
  messages: Message[]
  agents: Agent[]
  workflows: Workflow[]
  generating: boolean
  workbenchOpen: boolean
}>()

const emit = defineEmits<{
  send: [content: string, mentions: string[], mode: 'manager' | 'direct']
  abort: []
  openTask: [workflowId: string, taskId: string]
  openArtifact: [rel: string]
  answerDecision: [taskId: string, answer: string]
  renameSession: [title: string]
  openSearch: []
  toggleWorkbench: []
}>()

const draft = ref('')
const mentions = ref<string[]>([])
const mode = ref<'manager' | 'direct'>('manager')
const showMention = ref(false)
const scrollEl = ref<HTMLElement | null>(null)
const mentionWrap = ref<HTMLElement | null>(null)
const nearBottom = ref(true)

function onDocClick(e: MouseEvent) {
  if (showMention.value && mentionWrap.value && !mentionWrap.value.contains(e.target as Node)) {
    showMention.value = false
  }
}
function onScroll() {
  const el = scrollEl.value
  if (!el) return
  nearBottom.value = el.scrollHeight - el.scrollTop - el.clientHeight < 120
}
function scrollToBottom(force = false) {
  if (!force && !nearBottom.value) return
  nextTick(() => {
    if (scrollEl.value) scrollEl.value.scrollTop = scrollEl.value.scrollHeight
  })
}
onMounted(() => document.addEventListener('mousedown', onDocClick))
onUnmounted(() => document.removeEventListener('mousedown', onDocClick))

watch(() => props.sessionId, () => {
  nearBottom.value = true
  scrollToBottom(true)
})
watch(() => props.messages.length, () => scrollToBottom(false))
watch(
  () => props.messages[props.messages.length - 1]?.content,
  () => scrollToBottom(false)
)

function toggleMention(id: string) {
  const i = mentions.value.indexOf(id)
  if (i >= 0) mentions.value.splice(i, 1)
  else mentions.value.push(id)
}

function send() {
  if (props.generating) return
  const text = draft.value.trim()
  if (!text) return
  nearBottom.value = true
  emit('send', text, [...mentions.value], mode.value)
  draft.value = ''
  mentions.value = []
  showMention.value = false
}

function onKeydown(e: KeyboardEvent) {
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault()
    if (!props.generating) send()
  }
}

function isMarkdownMsg(msg: Message): boolean {
  return msg.kind !== 'system' && msg.kind !== 'artifact'
}

function renderContent(msg: Message): string {
  return isMarkdownMsg(msg) ? renderMarkdown(msg.content) : msg.content
}

async function onBubbleClick(e: MouseEvent) {
  const target = e.target as HTMLElement | null
  const btn = target?.closest('.md-copy-btn') as HTMLButtonElement | null
  if (!btn) return
  const code = btn.closest('.md-code-wrap')?.querySelector('pre code')?.textContent ?? ''
  if (!code) return
  try {
    await navigator.clipboard.writeText(code)
    const prev = btn.textContent
    btn.textContent = '已复制'
    setTimeout(() => { btn.textContent = prev || '复制' }, 1500)
  } catch {
    btn.textContent = '复制失败'
    setTimeout(() => { btn.textContent = '复制' }, 1500)
  }
}

function renameTitle() {
  const next = window.prompt('修改会话名称', props.title || '')
  if (next && next.trim() && next.trim() !== props.title) {
    emit('renameSession', next.trim())
  }
}

function promptCustomAnswer(d: DecisionPayload) {
  const answer = window.prompt(`回答：${d.question}`)
  if (answer && answer.trim()) emit('answerDecision', d.taskId, answer.trim())
}

function findWorkflow(taskId: string): { wf: Workflow; taskId: string } | null {
  for (const wf of props.workflows) {
    if (wf.id === taskId && wf.tasks.length) return { wf, taskId: wf.tasks[0]!.id }
    const t = wf.tasks.find((t) => t.id === taskId)
    if (t) return { wf, taskId: t.id }
  }
  return null
}

function statusIcon(s: string): string {
  return s === 'done' ? '✓' : s === 'running' ? '⟳' : s === 'error' ? '✗' : s === 'blocked' ? '⏸' : '○'
}

function agentName(id: string): string {
  return props.agents.find((a) => a.id === id)?.name ?? id
}

function formatSize(bytes: number): string {
  if (!bytes) return '—'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

function fileBadge(name: string): { glyph: string; color: string } {
  const ext = name.split('.').pop()?.toLowerCase() ?? ''
  const map: Record<string, { glyph: string; color: string }> = {
    md: { glyph: 'M', color: '#1d9e75' },
    txt: { glyph: '≡', color: '#5c8fb8' },
    html: { glyph: '◇', color: '#e06c3b' },
    htm: { glyph: '◇', color: '#e06c3b' },
    css: { glyph: '#', color: '#6b7fd7' },
    js: { glyph: 'JS', color: '#d4a72c' },
    ts: { glyph: 'TS', color: '#3178c6' },
    vue: { glyph: 'V', color: '#41b883' },
    json: { glyph: '{}', color: '#b08968' },
    py: { glyph: 'Py', color: '#4b8bbe' },
    java: { glyph: 'J', color: '#d97a3b' },
    sql: { glyph: 'DB', color: '#7b8fd0' },
    png: { glyph: '▣', color: '#a06bd7' },
    jpg: { glyph: '▣', color: '#a06bd7' },
    svg: { glyph: '◈', color: '#c07fd7' }
  }
  return map[ext] ?? { glyph: '?', color: '#6b7fd7' }
}
</script>

<template>
  <div class="panel panel-center">
    <div class="panel-head chat-head">
      <span class="chat-title">{{ props.title || '新会话' }}</span>
      <button class="ghost edit-title" title="重命名会话" @click="renameTitle">✎</button>
      <span style="flex:1"></span>
      <button class="head-icon" title="对话搜索 / 对话记录" @click="emit('openSearch')">
        <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <circle cx="10.8" cy="10.8" r="6.5" /><path d="m15.8 15.8 4.2 4.2" />
        </svg>
      </button>
      <button
        class="head-icon"
        :class="{ on: props.workbenchOpen }"
        title="展开 / 收起工作台"
        @click="emit('toggleWorkbench')"
      >
        <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <rect x="3" y="4.5" width="18" height="15" rx="2" /><path d="M14.5 4.5v15" />
        </svg>
      </button>
    </div>

    <div class="chat-scroll" ref="scrollEl" @scroll="onScroll">
      <div class="chat-inner">
      <div v-if="!props.messages.length" class="chat-empty">
        <div style="font-size:34px">💬</div>
        <div class="big">群里还很安静</div>
        <div>在下面说句话，@管家 让它拆任务，或者直接 @某个 AI 派活</div>
      </div>

      <div
        v-for="msg in props.messages"
        :key="msg.id"
        :id="'msg-' + msg.id"
        class="msg"
        :class="{
          mine: msg.senderId === 'owner',
          system: msg.kind === 'system' && !msg.artifactCards,
          artifact: msg.kind === 'artifact',
          cards: !!msg.artifactCards?.length,
          decision: (msg.kind === 'decision' || msg.kind === 'approval') && !!msg.decision,
          report: !!msg.report
        }"
      >
        <div class="avatar" :style="{ background: msg.senderId === 'owner' ? 'var(--accent-soft)' : 'var(--bg-3)' }">
          {{ msg.avatar }}
        </div>
        <div class="msg-body">
          <div class="msg-meta">
            <span class="who">{{ msg.senderName }}</span>
            <span>{{ new Date(msg.timestamp).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' }) }}</span>
          </div>
          <div
            v-if="isMarkdownMsg(msg)"
            class="bubble md"
            v-html="renderContent(msg)"
            @click="onBubbleClick"
          ></div>
          <div v-else class="bubble">{{ msg.content }}</div>

          <div v-if="msg.decision" class="decision-card" :class="{ resolved: msg.decision.resolved }">
            <div class="decision-head">
              <span class="decision-badge">{{ msg.decision.kind === 'approval' ? '权限批准' : '需要拍板' }}</span>
              <span v-if="msg.decision.resolved" class="decision-done">已回答</span>
            </div>
            <div class="decision-q">{{ msg.decision.question }}</div>
            <div v-if="!msg.decision.resolved" class="decision-options">
              <button
                v-for="opt in msg.decision.options"
                :key="opt"
                class="decision-opt"
                @click="emit('answerDecision', msg.decision.taskId, opt)"
              >{{ opt }}</button>
              <button class="decision-opt custom" @click="promptCustomAnswer(msg.decision)">自定义回答…</button>
            </div>
            <div v-else class="decision-answer">群主回答：{{ msg.decision.answer }}</div>
          </div>

          <div v-if="msg.report" class="report-strip">
            <span class="report-tag" :class="msg.report.outcome">{{ msg.report.outcome === 'succeeded' ? '完成' : '失败' }}</span>
            <span v-if="msg.report.did">做了：{{ msg.report.did }}</span>
            <span v-if="msg.report.found">发现：{{ msg.report.found }}</span>
            <span v-if="msg.report.remaining">剩余：{{ msg.report.remaining }}</span>
          </div>

          <div v-if="msg.artifactCards?.length" class="artifact-cards">
            <div
              v-for="f in msg.artifactCards"
              :key="f.rel || f.name"
              class="artifact-card"
              :title="`打开 ${f.name}`"
              @click="emit('openArtifact', f.rel || f.name)"
            >
              <span class="file-badge" :style="{ background: fileBadge(f.name).color }">{{ fileBadge(f.name).glyph }}</span>
              <div class="card-meta">
                <div class="card-name">{{ f.name }}</div>
                <div class="card-size">{{ formatSize(f.size) }}</div>
              </div>
            </div>
          </div>

          <div v-if="msg.kind === 'taskcard' && msg.taskId" class="taskcard">
            <div
              v-for="task in (findWorkflow(msg.taskId)?.wf.tasks || [])"
              :key="task.id"
              class="taskrow"
              @click="emit('openTask', findWorkflow(msg.taskId)!.wf.id, task.id)"
            >
              <span class="st" :class="task.status">{{ statusIcon(task.status) }}</span>
              <span class="ttl">{{ task.title }}</span>
              <span class="who">@{{ agentName(task.assigneeId) }}</span>
            </div>
          </div>
        </div>
      </div>
      </div>
    </div>

    <div class="composer-wrap">
      <div class="composer-card">
        <textarea
          v-model="draft"
          class="composer-input"
          placeholder="今天帮你做些什么？@ 选择成员派活，Enter 发送"
          @keydown="onKeydown"
        ></textarea>
        <div class="composer-bar">
          <div class="mode-switch">
            <button :class="{ active: mode === 'manager' }" @click="mode = 'manager'">管家调度</button>
            <button :class="{ active: mode === 'direct' }" @click="mode = 'direct'">直接指派</button>
          </div>
          <div class="mention-wrap" ref="mentionWrap">
            <button
              class="mention-trigger"
              :class="{ on: showMention || mentions.length > 0 }"
              @click="showMention = !showMention"
            >
              @ 成员<span v-if="mentions.length" class="mention-count">{{ mentions.length }}</span>
              <span class="caret">{{ showMention ? '▴' : '▾' }}</span>
            </button>
            <div v-if="showMention" class="mention-menu">
              <div class="mention-menu-head">
                <span>@ 要派给谁</span>
                <button v-if="mentions.length" class="ghost" @click="mentions = []">清空</button>
              </div>
              <button
                v-for="a in props.agents"
                :key="a.id"
                class="mention-option"
                :class="{ on: mentions.includes(a.id) }"
                @click="toggleMention(a.id)"
              >
                <span class="opt-avatar">{{ a.avatar }}</span>
                <span class="opt-name">{{ a.name }}<small>{{ a.isManager ? '群管家' : 'AI 成员' }}</small></span>
                <span class="opt-check">{{ mentions.includes(a.id) ? '✓' : '' }}</span>
              </button>
            </div>
          </div>
          <span style="flex:1"></span>
          <button
            v-if="!props.generating"
            class="send-btn"
            title="发送"
            @click="send"
          >
            <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
              <path d="M12 4.5 5.5 11h4.2v8.5h4.6V11h4.2z" fill="currentColor" />
            </svg>
          </button>
          <button
            v-else
            class="stop-btn"
            title="点击终止生成"
            @click="emit('abort')"
          >
            <span class="stop-square"></span>
          </button>
        </div>
      </div>
    </div>
  </div>
</template>
