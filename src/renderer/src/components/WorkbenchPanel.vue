<script setup lang="ts">
import { ref, computed } from 'vue'
import type { Workflow, WorkflowTask, Agent, Message } from '../../../shared/types'

const props = defineProps<{
  workflows: Workflow[]
  agents: Agent[]
  messages: Message[]
  artifacts: string[]
  sessionId: string
}>()

const emit = defineEmits<{
  editTask: [workflowId: string, taskId: string, patch: Partial<WorkflowTask>]
  rerunTask: [workflowId: string, taskId: string]
  openArtifact: [rel: string]
  openArtifacts: []
  openShared: []
  openPrivate: [agentId: string]
}>()

const expanded = ref<Record<string, boolean>>({})
const detailTask = ref<Record<string, boolean>>({})
const sectionOpen = ref<Record<string, boolean>>({
  workflow: true,
  trace: true,
  artifacts: true,
  resources: true
})
const editing = ref<string | null>(null)
const editTitle = ref('')
const editInstruction = ref('')
const editAssignee = ref('')

function toggleSection(key: string) { sectionOpen.value[key] = !sectionOpen.value[key] }
function toggle(wfId: string) { expanded.value[wfId] = !expanded.value[wfId] }
function toggleDetail(key: string) { detailTask.value[key] = !detailTask.value[key] }

function startEdit(wf: Workflow, t: WorkflowTask) {
  editing.value = `${wf.id}:${t.id}`
  editTitle.value = t.title
  editInstruction.value = t.instruction
  editAssignee.value = t.assigneeId
}
function saveEdit(wf: Workflow, t: WorkflowTask) {
  emit('editTask', wf.id, t.id, {
    title: editTitle.value,
    instruction: editInstruction.value,
    assigneeId: editAssignee.value
  })
  editing.value = null
}
function cancelEdit() { editing.value = null }

function statusIcon(s: string): string {
  return s === 'done' ? '✓' : s === 'running' ? '⟳' : s === 'error' ? '✗' : s === 'blocked' ? '⏸' : '○'
}
function agentName(id: string): string {
  return props.agents.find((a) => a.id === id)?.name ?? id
}
function statusLabel(s: string): string {
  return ({ planning: '规划中', running: '进行中', done: '已完成', error: '有错误' } as Record<string, string>)[s] || s
}
function fileIcon(name: string): string {
  const ext = name.split('.').pop()?.toLowerCase()
  if (ext === 'html' || ext === 'htm') return '◈'
  if (ext === 'md' || ext === 'txt') return '▤'
  if (ext === 'json' || ext === 'js' || ext === 'ts') return '{}'
  return '▧'
}

/** 调用链：由最新工作流的任务依赖与执行者构成 */
const callChain = computed(() => {
  const wf = props.workflows[0]
  if (!wf) return []
  const manager = props.agents.find((a) => a.isManager) ?? props.agents[0]
  return wf.tasks.map((t) => ({
    id: t.id,
    title: t.title,
    from: manager?.name ?? '管家',
    to: agentName(t.assigneeId),
    deps: t.deps.map((d) => wf.tasks.find((x) => x.id === d)?.title ?? d),
    status: t.status
  }))
})

interface TraceItem {
  id: string
  from: string
  avatar: string
  to: string[]
  text: string
  time: number
  kind: 'task' | 'talk' | 'artifact' | 'decision'
}

/** 协作轨迹：AI 之间的调用派活与互相交流，按时间排序 */
const trace = computed<TraceItem[]>(() => {
  const out: TraceItem[] = []
  for (const m of props.messages) {
    if (m.senderId === 'owner' || m.senderId === 'system') continue
    const to = (m.mentions || []).filter((id) => id !== 'owner').map((id) => agentName(id))
    if (m.kind === 'taskcard') {
      out.push({ id: m.id, from: m.senderName, avatar: m.avatar, to, text: m.content, time: m.timestamp, kind: 'task' })
    } else if (m.kind === 'artifact') {
      out.push({ id: m.id, from: m.senderName, avatar: m.avatar, to, text: m.content, time: m.timestamp, kind: 'artifact' })
    } else if (m.kind === 'decision' || m.kind === 'approval') {
      out.push({ id: m.id, from: m.senderName, avatar: m.avatar, to, text: `[${m.kind === 'approval' ? '权限批准' : '需要拍板'}] ${m.decision?.question ?? m.content}`, time: m.timestamp, kind: 'decision' })
    } else {
      out.push({ id: m.id, from: m.senderName, avatar: m.avatar, to, text: m.content, time: m.timestamp, kind: 'talk' })
    }
  }
  return out.sort((a, b) => a.time - b.time)
})

function traceTime(t: number): string {
  return new Date(t).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', second: '2-digit' })
}
</script>

<template>
  <div class="panel panel-right">
    <div class="panel-body section-body-wrap">
      <div class="section-head" @click="toggleSection('workflow')">
        <span class="section-caret">{{ sectionOpen.workflow ? '▾' : '▸' }}</span>
        <span class="panel-title">工作流</span>
        <span style="flex:1"></span>
        <span style="font-size:11px;color:var(--text-2)">{{ props.workflows.length }}</span>
      </div>
      <div class="section-content" v-if="sectionOpen.workflow">
      <div v-if="!props.workflows.length" style="font-size:12px;color:var(--text-2);padding:8px 2px">发一条任务，工作流会出现在这里</div>

      <div v-for="wf in props.workflows" :key="wf.id" class="wf-card">
        <div class="wf-head" @click="toggle(wf.id)">
          <span style="color:var(--text-2)">{{ expanded[wf.id] ? '▾' : '▸' }}</span>
          <span class="goal">{{ wf.goal }}</span>
          <span class="status" :class="wf.status">{{ statusLabel(wf.status) }}</span>
        </div>
        <div v-if="expanded[wf.id]" class="wf-tasks">
          <div v-for="t in wf.tasks" :key="t.id" class="wf-task">
            <div class="row" @click="toggleDetail(`${wf.id}:${t.id}`)" style="cursor:pointer">
              <span class="st" :class="t.status">{{ statusIcon(t.status) }}</span>
              <span style="flex:1">{{ t.title }}</span>
              <span style="color:var(--text-2);font-size:11px">{{ agentName(t.assigneeId) }}</span>
              <span style="color:var(--text-2)">{{ detailTask[`${wf.id}:${t.id}`] ? '▾' : '▸' }}</span>
            </div>

            <div v-if="detailTask[`${wf.id}:${t.id}`]" class="detail">
              <template v-if="editing === `${wf.id}:${t.id}`">
                <div class="field" style="margin-bottom:8px">
                  <label>任务标题</label>
                  <input v-model="editTitle" />
                </div>
                <div class="field" style="margin-bottom:8px">
                  <label>具体要求</label>
                  <textarea v-model="editInstruction" rows="3"></textarea>
                </div>
                <div class="field" style="margin-bottom:8px">
                  <label>执行者</label>
                  <select v-model="editAssignee">
                    <option v-for="a in props.agents" :key="a.id" :value="a.id">{{ a.name }}</option>
                  </select>
                </div>
                <div class="wf-actions">
                  <button class="primary" @click="saveEdit(wf, t)">保存</button>
                  <button @click="cancelEdit">取消</button>
                </div>
              </template>
              <template v-else>
                <div style="color:var(--text-2)">指令</div>
                <div>{{ t.instruction }}</div>
                <div v-if="t.result" style="margin-top:8px;color:var(--text-2)">结果</div>
                <div v-if="t.result">{{ t.result }}</div>
                <div v-if="t.decisionNote" class="decision-note">决策：{{ t.decisionNote }}</div>
                <div v-if="t.report" class="outcome-box">
                  <div class="outcome-head">
                    <span class="report-tag" :class="t.report.outcome">{{ t.report.outcome === 'succeeded' ? '✓ 完成汇报' : '✗ 失败汇报' }}</span>
                  </div>
                  <div v-if="t.report.did"><b>做了：</b>{{ t.report.did }}</div>
                  <div v-if="t.report.found"><b>发现：</b>{{ t.report.found }}</div>
                  <div v-if="t.report.remaining"><b>剩余：</b>{{ t.report.remaining }}</div>
                </div>
                <div v-if="t.artifacts.length" class="files">
                  <span
                    v-for="f in t.artifacts"
                    :key="f"
                    class="file-chip"
                    @click="emit('openArtifact', f)"
                  >{{ f }}</span>
                </div>
                <div class="wf-actions">
                  <button @click="startEdit(wf, t)">编辑</button>
                  <button @click="emit('rerunTask', wf.id, t.id)">重跑</button>
                </div>
              </template>
            </div>
          </div>
        </div>
      </div>
      </div>

      <div class="section-head" @click="toggleSection('trace')">
        <span class="section-caret">{{ sectionOpen.trace ? '▾' : '▸' }}</span>
        <span class="panel-title">协作轨迹</span>
        <span style="flex:1"></span>
        <span style="font-size:11px;color:var(--text-2)">{{ trace.length }} 条</span>
      </div>
      <div class="section-content" v-if="sectionOpen.trace">
      <div v-if="!callChain.length && !trace.length" style="font-size:11px;color:var(--text-2);padding:4px 2px">开始任务后，AI 的调用与对话会记录在这里</div>
      <div v-if="callChain.length" class="chain-box">
        <div class="chain-label">调用关系</div>
        <div v-for="c in callChain" :key="c.id" class="chain-row">
          <span class="chain-from">{{ c.from }}</span>
          <span class="chain-arrow">→</span>
          <span class="chain-to">{{ c.to }}</span>
          <span class="chain-st" :class="c.status">{{ statusIcon(c.status) }}</span>
          <div class="chain-detail">{{ c.title }}<template v-if="c.deps.length"> · 依赖 {{ c.deps.join('、') }}</template></div>
        </div>
      </div>
      <div v-if="trace.length" class="trace-list">
        <div v-for="t in trace" :key="t.id" class="trace-item" :class="t.kind">
          <div class="trace-head">
            <span class="trace-avatar">{{ t.avatar }}</span>
            <span class="trace-from">{{ t.from }}</span>
            <template v-if="t.to.length">
              <span class="trace-arrow">→</span>
              <span class="trace-to">@{{ t.to.join(' @') }}</span>
            </template>
            <span style="flex:1"></span>
            <span class="trace-time">{{ traceTime(t.time) }}</span>
          </div>
          <div class="trace-text">{{ t.text }}</div>
        </div>
      </div>
      </div>

      <div class="section-head" @click="toggleSection('artifacts')">
        <span class="section-caret">{{ sectionOpen.artifacts ? '▾' : '▸' }}</span>
        <span class="panel-title">产物</span>
        <span style="flex:1"></span>
        <button class="ghost" title="打开产物文件夹" @click.stop="emit('openArtifacts')">📁</button>
      </div>
      <div class="section-content" v-if="sectionOpen.artifacts">
        <div v-if="!props.artifacts.length" style="font-size:11px;color:var(--text-2);padding:4px 2px">暂无产物</div>
        <div v-for="f in props.artifacts" :key="f" class="artifact-item" @click="emit('openArtifact', f)">
          <span class="ic">{{ fileIcon(f) }}</span>
          <span>{{ f }}</span>
        </div>
      </div>

      <div class="section-head" @click="toggleSection('resources')">
        <span class="section-caret">{{ sectionOpen.resources ? '▾' : '▸' }}</span>
        <span class="panel-title">资源库</span>
      </div>
      <div class="section-content" v-if="sectionOpen.resources">
        <div class="res-box">
          <div class="res-head">
            <span class="label">共享库 · 全员可读</span>
            <button class="ghost res-btn" title="打开共享库文件夹" @click="emit('openShared')">📁 打开</button>
          </div>
          <div class="path">sessions/{{ props.sessionId }}/shared/</div>
        </div>
        <div class="res-box">
          <div class="label">私有库 · 各自隔离</div>
          <div class="path">sessions/{{ props.sessionId }}/private/&lt;AI&gt;/</div>
          <div class="res-agents">
            <button
              v-for="a in props.agents"
              :key="a.id"
              class="file-chip"
              :title="`打开 ${a.name} 的私有库`"
              @click="emit('openPrivate', a.id)"
            >{{ a.avatar }} {{ a.name }}</button>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>
