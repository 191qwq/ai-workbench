<script setup lang="ts">
import { ref, computed, onMounted, nextTick } from 'vue'
import type { AppConfig, Provider, Agent, ProviderPreset, PermissionMode } from '../../../shared/types'

const props = defineProps<{
  config: AppConfig
  testing: string | null
  initialTab?: string
  focusAgentId?: string | null
  bgDataUrl?: string | null
}>()
const emit = defineEmits<{
  close: []
  save: [cfg: AppConfig]
  test: [provider: Provider]
  setTheme: [theme: 'dark' | 'light']
  setBackgroundFit: [fit: 'cover' | 'contain' | 'fill']
  pickBackground: []
  clearBackground: []
}>()

const draft = ref<AppConfig>(JSON.parse(JSON.stringify(props.config)))
const tab = ref<'api' | 'agents' | 'appearance'>(
  props.initialTab === 'appearance' || props.initialTab === 'agents' ? props.initialTab : 'api'
)
const focusAgent = ref<string | null>(props.focusAgentId ?? null)
const bgStyle = computed(() =>
  props.bgDataUrl ? { backgroundImage: `url("${props.bgDataUrl}")` } : {}
)
const showEmoji = ref<string | null>(null)
const memoryOpen = ref<string | null>(null)
const soulText = ref('')
const memText = ref('')
const memorySaving = ref(false)
const memoryToast = ref('')

async function toggleMemory(agent: Agent) {
  if (memoryOpen.value === agent.id) {
    memoryOpen.value = null
    return
  }
  memoryOpen.value = agent.id
  soulText.value = await window.api.memory.get(agent.id, 'SOUL')
  memText.value = await window.api.memory.get(agent.id, 'MEMORY')
}

async function saveMemory(agent: Agent) {
  memorySaving.value = true
  await window.api.memory.save(agent.id, 'SOUL', soulText.value)
  await window.api.memory.save(agent.id, 'MEMORY', memText.value)
  memorySaving.value = false
  memoryToast.value = `已保存「${agent.name}」的记忆文件`
  setTimeout(() => { memoryToast.value = '' }, 2200)
}

const presets: Array<{ key: ProviderPreset; label: string; baseURL: string; model: string }> = [
  { key: 'deepseek', label: 'DeepSeek', baseURL: 'https://api.deepseek.com/v1', model: 'deepseek-chat' },
  { key: 'openai', label: 'OpenAI', baseURL: 'https://api.openai.com/v1', model: 'gpt-4o-mini' },
  { key: 'qwen', label: '通义千问', baseURL: 'https://dashscope.aliyuncs.com/compatible-mode/v1', model: 'qwen-plus' },
  { key: 'moonshot', label: 'Kimi', baseURL: 'https://api.moonshot.cn/v1', model: 'moonshot-v1-8k' },
  { key: 'ollama', label: '本地 Ollama', baseURL: 'http://localhost:11434/v1', model: 'qwen2.5' },
  { key: 'custom', label: '自定义', baseURL: '', model: '' }
]

const emojis = ['🧭', '📋', '⚙️', '🔍', '🤖', '💡', '🎨', '📊', '🛠️', '🧠', '📝', '🔧', '🌐', '📌', '🎯', '🦾']

function addProvider() {
  draft.value.providers.push({
    id: `p-${Date.now()}`,
    name: '新 API',
    preset: 'custom',
    baseURL: '',
    apiKey: '',
    model: ''
  })
}
function removeProvider(i: number) {
  if (draft.value.providers.length <= 1) {
    window.alert('至少保留一个模型 API')
    return
  }
  const target = draft.value.providers[i]
  if (!target) return
  const usedBy = draft.value.agents.filter((a) => a.providerId === target.id)
  if (usedBy.length) {
    const names = usedBy.map((a) => a.name).join('、')
    if (!window.confirm(`API「${target.name}」正被「${names}」使用，删除后将自动切换为第一个可用 API，确定删除吗？`)) {
      return
    }
  }
  draft.value.providers.splice(i, 1)
  const fallbackId = draft.value.providers[0]!.id
  for (const a of usedBy) a.providerId = fallbackId
}
function applyPreset(p: Provider, key: ProviderPreset) {
  const pre = presets.find((x) => x.key === key)
  if (!pre) return
  p.preset = key
  p.baseURL = pre.baseURL
  p.model = pre.model
  if (key === 'deepseek') p.name = 'DeepSeek'
  else if (key === 'openai') p.name = 'OpenAI'
  else if (key === 'ollama') p.name = '本地 Ollama'
}

function addAgent() {
  draft.value.agents.push({
    id: `a-${Date.now()}`,
    name: '新 AI',
    avatar: '🤖',
    role: '通用 AI 助手。',
    providerId: draft.value.providers[0]?.id ?? '',
    isManager: false,
    color: '#7F77DD',
    permission: 'full'
  })
}
function removeAgent(i: number) {
  if (draft.value.agents.length <= 1) {
    window.alert('至少保留一个 AI 成员')
    return
  }
  const [removed] = draft.value.agents.splice(i, 1)
  if (removed?.isManager && !draft.value.agents.some((a) => a.isManager) && draft.value.agents.length) {
    draft.value.agents[0]!.isManager = true
  }
}
function setManager(agent: Agent) {
  for (const a of draft.value.agents) a.isManager = a.id === agent.id
}
function pickAvatar(a: Agent, e: string) {
  a.avatar = e
  showEmoji.value = null
}

function save() {
  if (draft.value.agents.length && !draft.value.agents.some((a) => a.isManager)) {
    draft.value.agents[0]!.isManager = true
  }
  const fallbackProviderId = draft.value.providers[0]?.id ?? ''
  const validProviderIds = new Set(draft.value.providers.map((p) => p.id))
  for (const a of draft.value.agents) {
    if (!validProviderIds.has(a.providerId)) a.providerId = fallbackProviderId
  }
  emit('save', JSON.parse(JSON.stringify(draft.value)))
}

onMounted(async () => {
  if (props.focusAgentId) {
    await nextTick()
    const el = document.querySelector('.subcard.focused')
    el?.scrollIntoView({ behavior: 'smooth', block: 'center' })
  }
})
</script>

<template>
  <div class="modal-mask" @click.self="emit('close')">
    <div class="modal">
      <div class="modal-head">
        <h2>设置</h2>
        <span style="flex:1"></span>
        <button class="ghost" @click="emit('close')">✕</button>
      </div>
      <div class="modal-body">
        <div class="tabs">
          <button :class="{ active: tab === 'api' }" @click="tab = 'api'">模型 API</button>
          <button :class="{ active: tab === 'agents' }" @click="tab = 'agents'">AI 成员</button>
          <button :class="{ active: tab === 'appearance' }" @click="tab = 'appearance'">外观</button>
        </div>

        <template v-if="tab === 'api'">
          <div class="field">
            <label>会话根目录（产物放这里）</label>
            <input v-model="draft.sessionsDir" />
            <div class="hint">相对路径基于项目目录，绝对路径直接填。每次会话会在此下建一个文件夹。</div>
          </div>
          <div v-for="(p, i) in draft.providers" :key="p.id" class="subcard">
            <div class="subcard-head">
              <input v-model="p.name" style="flex:1;font-weight:500" />
              <button class="danger ghost" title="删除" @click="removeProvider(i)">删除</button>
            </div>
            <div class="field">
              <label>预设</label>
              <select :value="p.preset" @change="applyPreset(p, ($event.target as HTMLSelectElement).value as ProviderPreset)">
                <option v-for="pre in presets" :key="pre.key" :value="pre.key">{{ pre.label }}</option>
              </select>
            </div>
            <div class="field-row">
              <div class="field">
                <label>Base URL</label>
                <input v-model="p.baseURL" placeholder="https://api.deepseek.com/v1" />
              </div>
              <div class="field">
                <label>模型名</label>
                <input v-model="p.model" placeholder="deepseek-chat" />
              </div>
            </div>
            <div class="field">
              <label>API Key</label>
              <input v-model="p.apiKey" type="password" placeholder="sk-..." />
              <div class="hint">只存在本机 config.json，不随代码提交。Ollama 可留空。</div>
            </div>
            <button :disabled="props.testing === p.id" @click="emit('test', JSON.parse(JSON.stringify(p)))">
              {{ props.testing === p.id ? '测试中…' : '测试连接' }}
            </button>
          </div>
          <button @click="addProvider">＋ 添加 API</button>
        </template>

        <template v-else-if="tab === 'agents'">
          <div v-for="(a, i) in draft.agents" :key="a.id" class="subcard" :class="{ focused: focusAgent === a.id }">
            <div class="subcard-head">
              <div class="avatar" :style="{ background: a.color + '33', color: a.color }">{{ a.avatar }}</div>
              <input v-model="a.name" style="flex:1;font-weight:500" />
              <button v-if="!a.isManager" @click="setManager(a)">设为管家</button>
              <span v-else class="badge">当前管家</span>
              <button class="danger ghost" title="删除" @click="removeAgent(i)">删除</button>
            </div>
            <div class="field-row">
              <div class="field">
                <label>头像</label>
                <div style="display:flex;gap:8px;align-items:center">
                  <button @click="showEmoji = showEmoji === a.id ? null : a.id">选表情</button>
                  <span style="font-size:20px">{{ a.avatar }}</span>
                </div>
                <div v-if="showEmoji === a.id" class="emoji-grid" style="margin-top:8px">
                  <button v-for="e in emojis" :key="e" :class="{ on: a.avatar === e }" @click="pickAvatar(a, e)">{{ e }}</button>
                </div>
              </div>
              <div class="field">
                <label>标识色</label>
                <input v-model="a.color" type="color" style="height:38px;padding:4px" />
              </div>
            </div>
            <div class="field">
              <label>使用的 API</label>
              <select v-model="a.providerId">
                <option v-for="p in draft.providers" :key="p.id" :value="p.id">{{ p.name }}</option>
              </select>
            </div>
            <div class="field">
              <label>人设 / 职责</label>
              <textarea v-model="a.role" rows="2"></textarea>
            </div>
            <div class="field">
              <label>权限档位</label>
              <select v-model="a.permission">
                <option value="full">全权 · 可直接写产物</option>
                <option value="approve">写前批准 · 落盘前需群主确认</option>
                <option value="read">只读 · 只能发言，不写文件</option>
              </select>
              <div class="hint">「写前批准」会在 AI 准备写文件时弹出审批卡片；「只读」下 AI 只参与讨论。</div>
            </div>
            <div class="memory-entry">
              <button @click="toggleMemory(a)">{{ memoryOpen === a.id ? '收起记忆文件' : '📝 跨会话记忆 SOUL / MEMORY' }}</button>
              <span v-if="memoryToast && memoryOpen === a.id" class="memory-toast">{{ memoryToast }}</span>
            </div>
            <div v-if="memoryOpen === a.id" class="memory-editor">
              <div class="field">
                <label>SOUL.md · 身份设定（跨会话保留）</label>
                <textarea v-model="soulText" rows="3" placeholder="首次执行时会自动用人设初始化"></textarea>
              </div>
              <div class="field">
                <label>MEMORY.md · 长期记忆（可让 AI 自己总结沉淀）</label>
                <textarea v-model="memText" rows="4" placeholder="记录跨会话需要记住的事实、偏好、约定"></textarea>
              </div>
              <button class="primary" :disabled="memorySaving" @click="saveMemory(a)">
                {{ memorySaving ? '保存中…' : '保存记忆文件' }}
              </button>
              <div class="hint">存放在数据根目录 memory/{{ a.id }}/ 下，每次执行任务时自动注入到该 AI 的上下文。</div>
            </div>
          </div>
          <button @click="addAgent">＋ 添加 AI 成员</button>
        </template>

        <template v-else>
          <div class="field">
            <label>主题配色</label>
            <div class="theme-choices">
              <button
                class="theme-card"
                :class="{ on: props.config.theme === 'dark' }"
                @click="emit('setTheme', 'dark')"
              >
                <span class="swatch dark"></span>
                <span>深色</span>
              </button>
              <button
                class="theme-card"
                :class="{ on: props.config.theme === 'light' }"
                @click="emit('setTheme', 'light')"
              >
                <span class="swatch light"></span>
                <span>浅色</span>
              </button>
            </div>
          </div>

          <div class="field">
            <label>背景图</label>
            <div class="bg-preview" :style="bgStyle">
              <span v-if="!props.bgDataUrl" class="bg-empty">未设置背景图</span>
            </div>
            <div style="display:flex;gap:8px;margin-top:10px">
              <button @click="emit('pickBackground')">从文件夹选择…</button>
              <button v-if="props.bgDataUrl" class="danger" @click="emit('clearBackground')">清除背景图</button>
            </div>
            <div v-if="props.bgDataUrl" style="margin-top:14px">
              <label style="display:block;margin-bottom:8px">显示方式</label>
              <div class="bg-fit-choices">
                <button :class="{ on: (props.config.backgroundFit || 'contain') === 'contain' }" @click="emit('setBackgroundFit', 'contain')">完整显示</button>
                <button :class="{ on: props.config.backgroundFit === 'cover' }" @click="emit('setBackgroundFit', 'cover')">铺满裁切</button>
                <button :class="{ on: props.config.backgroundFit === 'fill' }" @click="emit('setBackgroundFit', 'fill')">拉伸铺满</button>
              </div>
              <div class="hint">「完整显示」不裁切图片；「铺满裁切」铺满窗口但会裁掉超出部分；「拉伸铺满」铺满但可能变形。</div>
            </div>
            <div class="hint">选中的图片会复制到本机配置目录，换图或删掉原文件都不影响显示。</div>
          </div>
        </template>
      </div>
      <div class="modal-foot">
        <button @click="emit('close')">取消</button>
        <button class="primary" @click="save">保存</button>
      </div>
    </div>
  </div>
</template>
