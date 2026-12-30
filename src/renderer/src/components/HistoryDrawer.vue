<script setup lang="ts">
import { ref, computed, nextTick, watch } from 'vue'
import type { Message } from '../../../shared/types'

const props = defineProps<{
  messages: Message[]
  open: boolean
  pinned: boolean
}>()

const emit = defineEmits<{
  open: []
  close: []
  jump: [id: string]
}>()

const query = ref('')
const searchEl = ref<HTMLInputElement | null>(null)

const list = computed(() => {
  const q = query.value.trim().toLowerCase()
  // 列出对话里的发言（含群主与 AI），按时间正序
  const items = props.messages.filter((m) => m.kind !== 'system' && m.kind !== 'taskcard')
  if (!q) return items
  return items.filter((m) => (m.content || '').toLowerCase().includes(q) || (m.senderName || '').toLowerCase().includes(q))
})

watch(
  () => props.pinned,
  (v) => {
    if (v) nextTick(() => searchEl.value?.focus())
  }
)

function pick(id: string) {
  emit('jump', id)
  if (props.pinned) emit('close')
}

function onClose() {
  query.value = ''
  emit('close')
}
</script>

<template>
  <div
    class="history-drawer"
    :class="{ open: props.open }"
    @mouseenter="emit('open')"
    @mouseleave="emit('close')"
  >
    <div class="history-grip" title="对话记录"><span>对话记录</span></div>
    <div class="history-card">
      <div class="history-head">
        <span class="history-title">对话记录</span>
        <span class="history-count">{{ list.length }}</span>
        <button v-if="props.pinned" class="history-x" title="关闭" @click="onClose">×</button>
      </div>
      <div class="history-search">
        <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
          <circle cx="10.8" cy="10.8" r="6.2" /><path d="m15.6 15.6 4.2 4.2" />
        </svg>
        <input ref="searchEl" v-model="query" placeholder="搜索对话内容…" />
      </div>
      <div class="history-list">
        <div v-if="!list.length" class="history-empty">暂无对话</div>
        <button
          v-for="m in list"
          :key="m.id"
          class="history-item"
          :class="{ mine: m.senderId === 'owner' }"
          @click="pick(m.id)"
        >
          <span class="hi-meta">
            <span class="hi-who">{{ m.senderName }}</span>
            <span class="hi-time">{{ new Date(m.timestamp).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' }) }}</span>
          </span>
          <span class="hi-text">{{ m.content }}</span>
        </button>
      </div>
    </div>
  </div>
</template>
