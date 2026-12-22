<script setup lang="ts">
import { ref, onMounted, onUnmounted } from 'vue'
import type { Agent, SessionMeta } from '../../../shared/types'

const props = defineProps<{
  sessions: SessionMeta[]
  activeSessionId: string
  agents: Agent[]
  agentStatus: Record<string, string>
  providerNames: Record<string, string>
}>()

const emit = defineEmits<{
  selectSession: [id: string]
  newSession: []
  deleteSession: [id: string]
  openFolder: [id: string]
  openSettings: []
  editAgent: [id: string]
  deleteAgent: [id: string]
}>()

type Menu = { x: number; y: number; kind: 'session' | 'agent'; id: string; name: string }
const menu = ref<Menu | null>(null)

function onSessionMenu(e: MouseEvent, s: SessionMeta) {
  e.preventDefault()
  menu.value = { x: e.clientX, y: e.clientY, kind: 'session', id: s.id, name: s.title }
}
function onAgentMenu(e: MouseEvent, a: Agent) {
  e.preventDefault()
  menu.value = { x: e.clientX, y: e.clientY, kind: 'agent', id: a.id, name: a.name }
}
function closeMenu() { menu.value = null }
function removeSession() {
  const id = menu.value?.id
  closeMenu()
  if (!id) return
  if (window.confirm('确定删除这个会话及其所有产物吗？此操作不可恢复。')) {
    emit('deleteSession', id)
  }
}
function openFolder() {
  const id = menu.value?.id
  closeMenu()
  if (id) emit('openFolder', id)
}
function editAgent() {
  const id = menu.value?.id
  closeMenu()
  if (id) emit('editAgent', id)
}
function removeAgent() {
  const id = menu.value?.id
  closeMenu()
  if (id) emit('deleteAgent', id)
}
onMounted(() => document.addEventListener('click', closeMenu))
onUnmounted(() => document.removeEventListener('click', closeMenu))

function statusText(id: string): string {
  const s = props.agentStatus[id] || 'idle'
  return s === 'busy' ? '忙碌' : s === 'error' ? '异常' : '在线'
}
</script>

<template>
  <div class="panel panel-left">
    <div class="panel-head">
      <span class="panel-title">会话</span>
      <span style="flex:1"></span>
      <button class="ghost" title="新建会话" @click="emit('newSession')">＋</button>
    </div>
    <div style="padding:8px 10px 0">
      <div
        v-for="s in props.sessions"
        :key="s.id"
        class="session-item"
        :class="{ active: s.id === props.activeSessionId }"
        @click="emit('selectSession', s.id)"
        @contextmenu="onSessionMenu($event, s)"
      >
        <div class="t"># {{ s.title }}</div>
        <div class="s">{{ new Date(s.updatedAt).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) }}</div>
      </div>
      <div v-if="!props.sessions.length" style="font-size:11px;color:var(--text-2);padding:6px 2px">还没有会话，点 ＋ 新建</div>
    </div>

    <div class="panel-head" style="margin-top:8px">
      <span class="panel-title">群成员</span>
      <span style="flex:1"></span>
      <button class="ghost" title="设置" @click="emit('openSettings')">⚙</button>
    </div>
    <div class="panel-body">
      <div class="member">
        <div class="avatar" style="background:var(--accent-soft);color:var(--accent-text)">👤</div>
        <div class="info">
          <div class="name">你 <span class="badge" style="background:var(--bg-3);color:var(--text-1)">群主</span></div>
          <div class="sub">真人</div>
        </div>
      </div>
      <div
        v-for="a in props.agents"
        :key="a.id"
        class="member"
        title="右键可编辑或删除"
        @contextmenu="onAgentMenu($event, a)"
      >
        <div class="avatar" :style="{ background: a.color + '33', color: a.color }">
          <img v-if="a.avatar.startsWith('file:')" :src="a.avatar" />
          <template v-else>{{ a.avatar || a.name.slice(0, 1) }}</template>
        </div>
        <div class="info">
          <div class="name">
            {{ a.name }}
            <span v-if="a.isManager" class="badge">调度</span>
          </div>
          <div class="sub">{{ props.providerNames[a.providerId] || '未配置' }} · {{ statusText(a.id) }}</div>
        </div>
        <span class="status-dot" :class="props.agentStatus[a.id] || 'idle'"></span>
      </div>
    </div>

    <div v-if="menu" class="ctx-menu" :style="{ left: menu.x + 'px', top: menu.y + 'px' }" @click.stop>
      <template v-if="menu.kind === 'session'">
        <button @click="openFolder">📁 打开会话文件夹</button>
        <button class="danger" @click="removeSession">🗑 删除会话</button>
      </template>
      <template v-else>
        <div class="ctx-menu-title">{{ menu.name }}</div>
        <button @click="editAgent">✏️ 编辑成员</button>
        <button class="danger" @click="removeAgent">🗑 删除成员</button>
      </template>
    </div>
  </div>
</template>
