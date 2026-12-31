<script setup lang="ts">
import { computed, nextTick, ref, shallowReactive, watch } from 'vue'
import { ListWorkspace, PickWorkspace } from '@bridge'
import type { WorkspaceEntry } from '../lib/bridge.types'
import type { DocumentSession } from '../lib/document-session'
import { folderItems, matchingFiles, sameFile, tabName, type TreeItem } from '../lib/workspace'
import WorkspaceTools from './WorkspaceTools.vue'
import type { Place } from '../lib/workspace-tools'
import ToolbarIcon from '../ToolbarIcon.vue'

const props = defineProps<{ currentLine:()=>number; immersive: boolean; phone: boolean; tabs: DocumentSession[]; active: DocumentSession }>()
const emit = defineEmits<{ jump:[place:Place]; open: [path: string]; select: [doc: DocumentSession]; close: [doc: DocumentSession]; leave: [] }>()
const visible = defineModel<boolean>('visible', { required: true })
const restore = defineModel<boolean>('restore', { required: true })
const quick = defineModel<boolean>('quick', { required: true })
const root = ref('')
const children = shallowReactive(new Map<string, TreeItem[]>())
const expanded = shallowReactive(new Set<string>())
const busy = shallowReactive(new Set<string>())
const error = ref('')
const query = ref('')
const input = ref<HTMLInputElement>()
const selected = ref(0)
const resultLimit = ref(80)
const limit = ref(120)
let generation = 0
const rootName = computed(() => {
  try { return decodeURIComponent(root.value).split(/[\\/]/).filter(Boolean).pop() } catch { return root.value }
})
function replaceRoot(path: string, items?: WorkspaceEntry[]) {
  generation++
  root.value = path
  expanded.clear()
  children.clear()
  busy.clear()
  query.value = error.value = ''
  limit.value = 120
  if (items) children.set('', folderItems(items))
  else void expand()
}
defineExpose({ replaceRoot })
async function choose() {
  try {
    const path = await PickWorkspace()
    if (path) replaceRoot(path)
  } catch (e) {
    if (!/cancelled/i.test(String(e))) error.value = '无法授权，请选择本地文件夹或单独打开文件。'
  }
}
async function expand(parent?: TreeItem) {
  const id = parent?.id || ''
  if (busy.has(id)) return
  if (parent && expanded.delete(id)) return
  if (parent && children.has(id)) { expanded.add(id); return }
  const token = generation
  busy.add(id)
  error.value = ''
  try {
    const items = await ListWorkspace(root.value, id)
    if (token !== generation) return
    children.set(id, folderItems(items, parent))
    if (parent) expanded.add(id)
  } catch {
    if (token !== generation) return
    generation++
    busy.clear()
    children.clear()
    expanded.clear()
    error.value = '目录已移动或授权失效，请重新选择文件夹。'
  } finally {
    if (token === generation) busy.delete(id)
  }
}
const rows = computed(() => {
  const result: TreeItem[] = []
  function visit(id: string) {
    for (const child of children.get(id) || []) {
      result.push(child)
      if (child.directory && expanded.has(child.id)) visit(child.id)
    }
  }
  visit('')
  return result
})
const indexed = computed(() => {
  const files = [...children.values()].flat()
  if (!root.value) {
    for (const doc of props.tabs) {
      if (doc.filePath) files.push(...folderItems([{ id: doc.filePath, name: tabName(doc), directory: false }]))
    }
  }
  return files
})
const results = computed(() => matchingFiles(indexed.value, query.value))
watch(quick, async on => {
  if (!on) return
  query.value = ''
  selected.value = 0
  await nextTick()
  input.value?.focus()
}, { immediate: true })
watch(query, () => { selected.value = 0; resultLimit.value = 80 })
function move(offset: number) {
  selected.value = Math.max(0, Math.min(results.value.length - 1, selected.value + offset))
  nextTick(() => document.querySelector('.quick-result.chosen')?.scrollIntoView({block:'nearest'}))
}
function open(item?: TreeItem) {
  if (!item) return
  if (item.directory) { void expand(item); return }
  quick.value = false
  emit('open', item.id)
}
</script>
<template>
  <div v-if="visible && phone && !immersive" class="workspace-mask" @click="visible=false"></div>
  <aside v-show="visible && !immersive" class="workspace-pane" :class="{ drawer: phone }" aria-label="文件浏览器">
    <header><strong>工作区</strong><button aria-label="收起工作区" @click="visible=false"><ToolbarIcon name="close"/></button></header>
    <div class="tree-scroll">
      <template v-if="phone">
        <div class="caption">已打开 · {{ tabs.length }}</div>
        <div v-for="doc in tabs" :key="doc.filePath || doc.unnamed" class="mobile-doc" :class="{ chosen: doc===active }">
          <button @click="emit('select', doc)">{{ doc.dirty ? '● ' : '' }}{{ tabName(doc, tabs) }}</button>
          <button :aria-label="'关闭 '+tabName(doc)" @click="emit('close',doc)"><ToolbarIcon name="close"/></button>
        </div>
      </template>
      <WorkspaceTools :visible="visible" :root="root" :active="active" :tabs="tabs" :current-line="currentLine" @jump="emit('jump',$event)"/>
      <div class="caption" :title="root">{{ rootName || '文件夹' }}</div>
      <div class="controls">
        <button @click="choose"><ToolbarIcon name="open"/>选择文件夹</button>
        <button v-if="root" aria-label="刷新文件夹" @click="replaceRoot(root)"><ToolbarIcon name="update"/></button>
      </div>
      <p v-if="error" role="alert">{{ error }}</p>
      <p v-else-if="busy.has('')">读取目录中…</p>
      <p v-else-if="!rows.length">{{ root ? '没有 Markdown 文件或子目录' : '选择目录后，按需展开文件夹。' }}</p>
      <button v-for="item in rows.slice(0,limit)" :key="item.id" class="tree-entry" :title="item.relative"
        :aria-expanded="item.directory ? expanded.has(item.id) : undefined"
        :class="{ chosen: sameFile(item.id,active.filePath) }"
        :style="{paddingLeft: Math.min(72,8+item.depth*14)+'px'}" @click="open(item)">
        <ToolbarIcon :name="item.directory ? (expanded.has(item.id) ? 'down' : 'open') : 'edit'"/>
        <span>{{ item.name }}</span><small v-if="busy.has(item.id)">…</small>
      </button>
      <button v-if="rows.length>limit" @click="limit+=120">显示更多文件</button>
    </div>
    <footer>
      <label><input type="checkbox" v-model="restore"/>启动时恢复文档</label>
      <button :disabled="tabs.length>1" @click="emit('leave')">返回单文档模式</button>
      <small v-if="tabs.length>1">请先关闭其余文档</small>
    </footer>
  </aside>
  <div v-if="quick" class="modal-mask" @click.self="quick=false">
    <div class="modal quick" role="dialog" aria-label="快速打开">
      <header><strong>快速打开</strong><button aria-label="关闭搜索" @click="quick=false"><ToolbarIcon name="close"/></button></header>
      <input ref="input" v-model="query" aria-label="搜索文件名或相对路径" placeholder="搜索文件名或相对路径"
        @keydown.down.prevent="move(1)" @keydown.up.prevent="move(-1)"
        @keydown.enter="!$event.isComposing && open(results[selected])"/>
      <p>{{ root ? '已展开过的目录' : '已打开的文档' }} · {{ results.length }} 个结果</p>
      <div class="matches">
        <button v-for="(item,i) in results.slice(0, Math.max(resultLimit,selected+1))" :key="item.id"
          class="quick-result" :class="{chosen:i===selected}" @click="open(item)">
          <span>{{ item.name }}</span><small>{{ root ? item.relative : item.id }}</small>
        </button>
        <button v-if="results.length > Math.max(resultLimit,selected+1)" @click="resultLimit=Math.max(resultLimit,selected+1)+80">显示更多结果</button>
      </div>
    </div>
  </div>
</template>
<style scoped>
.workspace-pane { width: clamp(190px,20vw,280px); flex:none; display:flex; flex-direction:column; background:var(--paper); border-right:1px solid var(--border); font-size:14px; }
.workspace-mask { position:fixed; inset:0; background:#111a3066; z-index:91 }
.drawer { position:fixed; inset:0 auto 0 0; width:min(86vw,340px); z-index:92; box-shadow:6px 0 24px #13203424 }
header,.controls,.mobile-doc,footer label,button { display:flex; align-items:center; gap:8px }
header { justify-content:space-between; padding:8px 12px 8px 16px }
button { border-radius:7px; min-height:34px; padding:6px 8px; text-align:left }
.drawer button, .drawer label { min-height:44px }
button:disabled { opacity:.6; cursor:default }
button:hover { background:var(--hover) }
button svg { flex:none; color:var(--muted); width:16px }
.tree-scroll { flex:1; min-height:0; overflow:auto; padding:0 9px; overscroll-behavior:contain }
.controls { justify-content:space-between; margin-bottom:6px; color:var(--accent-border) }
.caption,p,small,footer { color:var(--muted); font-size:12px }
.caption { padding:12px 8px 6px; font-weight:600 }
p { margin:10px 8px; line-height:1.65 }
.tree-entry,.quick-result { width:100% }
.mobile-doc button:first-child { flex:1; display:block }
.mobile-doc button:first-child,.caption,.tree-entry span { overflow:hidden; text-overflow:ellipsis; white-space:nowrap }
.chosen { background:var(--accent); color:var(--accent-border); border-radius:7px }
footer { border-top:1px solid var(--border); padding:10px; }
footer small { padding-left:8px }
footer label { padding:7px; cursor:pointer }
.quick { width:min(540px,94vw); padding:14px }
.quick header { padding:0 2px 10px }
.quick input { width:100%; padding:11px; color:var(--fg); background:var(--input-bg); border:1px solid var(--border); border-radius:8px; font-size:16px }
.matches { max-height:45dvh; overflow:auto }
.quick-result { display:grid; gap:3px; overflow-wrap:anywhere; padding:9px 12px }
</style>
