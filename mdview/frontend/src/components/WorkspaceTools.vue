<script setup lang="ts">
import { onBeforeUnmount, ref, watch } from 'vue'
import { ListWorkspace, ReadWorkspaceText } from '@bridge'
import type { DocumentSession } from '../lib/document-session'
import { sameFile, tabName, folderItems, type TreeItem } from '../lib/workspace'
import { bookmark, loadPlaces, type Place } from '../lib/workspace-tools'

const props = defineProps<{ visible:boolean; root:string; active:DocumentSession; tabs:DocumentSession[]; currentLine:()=>number }>()
const emit = defineEmits<{ jump:[item:Place] }>()
const panel = ref('')
const places = ref(loadPlaces())
const message = ref('')
function save(next: Place[]) {
  try {
    localStorage.setItem('mdview.places', JSON.stringify(next))
    places.value = next
    message.value = ''
  } catch { message.value = '无法保存，请检查存储空间。' }
}
function favorite() {
  return places.value.find(p => !p.line && sameFile(p.path,props.active.filePath))
}
function remove(item:Place) {
  save(places.value.filter(p=>p!==item))
}
function toggleFavorite() {
  const old = favorite()
  if (old) return remove(old)
  save([...places.value,{path:props.active.filePath,name:tabName(props.active)}])
}
function addBookmark() {
  const doc = props.active
  const item = bookmark(doc.filePath,tabName(doc),doc.source,props.currentLine())
  if (!item) { message.value='当前位置没有可标记的段落'; return }
  if (places.value.some(p=>sameFile(p.path,item.path) && p.line===item.line && p.anchor===item.anchor)) {
    message.value = '该段落已有书签'
    return
  }
  save([...places.value,item])
}

function displayPath(path:string) {
  try { return decodeURIComponent(path.split('/document/').pop() || path) } catch { return path }
}

const query = ref('')
const hits = ref<Place[]>([])
const skipped = ref<string[]>([])
const read = ref(0)
const running = ref(false)
const summary = ref('')
const shown = ref(40)
let generation = 0
function stop() {
  generation++
  if (running.value) summary.value='已停止'
  running.value=false
}
function reset() {
  stop()
  hits.value=[]
  skipped.value=[]
  read.value=0
  shown.value=40
  summary.value=''
}
watch(() => props.root, reset, {flush:'sync'})
watch(panel, stop)
watch(() => props.visible, visible => { if (!visible) stop() })
onBeforeUnmount(stop)
async function search() {
  const needle=query.value.trim().toLowerCase()
  const root=props.root
  if (!needle || !root || running.value) return
  reset()
  const token=generation
  running.value=true
  const queue: (TreeItem|undefined)[] = [undefined]
  const visited = new Set<string>()
  let lastYield=performance.now()
  try {
    for (const folder of queue) {
      if (token!==generation) return
      let items:TreeItem[]
      try { items=folderItems(await ListWorkspace(root,folder?.id || ''),folder) }
      catch {
        if (token===generation) skipped.value.push(folder?.relative || root)
        continue
      }
      for (const file of items) {
        if (token!==generation) return
        if (visited.has(file.id)) continue
        visited.add(file.id)
        if (file.directory) { queue.push(file); continue }
        try {
          const disk = await ReadWorkspaceText(root,file.id)
          if (token!==generation) return
          const text = props.tabs.find(d=>sameFile(d.filePath,file.id) && d.dirty)?.source ?? disk
          const lines=text.split(/\r?\n/)
          for (let i=0;i<lines.length;i++) {
            const pos=lines[i].toLowerCase().indexOf(needle)
            if (pos<0) continue
            hits.value.push({path:file.id,name:file.relative,line:i+1,term:needle,context:lines[i].slice(Math.max(0,pos-30),pos+80)})
            if (hits.value.length>=1000) break
          }
          read.value++
          if (hits.value.length>=1000) { summary.value='仅显示前 1000 个命中行'; return }
        } catch {
          if (token===generation) skipped.value.push(file.relative)
        }
        if (performance.now()-lastYield>16) {
          await new Promise(resolve=>setTimeout(resolve,0))
          lastYield=performance.now()
        }
      }
    }
    if (token===generation) summary.value='已完成'
  } finally { if (token===generation) running.value=false }
}
</script>

<template>
  <section class="tools">
    <nav>
      <button v-for="name in ['全文搜索','收藏与书签']" :key="name" :aria-pressed="panel===name"
        @click="panel=panel===name?'':name">{{ name }}</button>
    </nav>
    <template v-if="panel==='全文搜索'">
      <small v-if="!root">请先选择文件夹</small>
      <template v-else>
        <input v-model="query" aria-label="工作区关键词" placeholder="搜索文件夹中的正文" @input="reset"
          @keydown.enter="!$event.isComposing && search()"/>
        <button v-if="running" @click="stop">停止搜索</button>
        <button v-else :disabled="!query.trim()" @click="search">开始搜索</button>
        <small v-if="summary || running">{{ summary || '搜索中' }} · 已读取 {{ read }} · {{ hits.length }} 行</small>
        <small v-for="path in skipped" :key="path">跳过 · {{ path }}</small>
        <button v-for="(item,i) in hits.slice(0,shown)" :key="i" class="workspace-hit" @click="emit('jump',item)">
          {{ item.name }} · {{ item.line }}<small>{{ item.context }}</small>
        </button>
        <button v-if="shown<hits.length" @click="shown+=40">更多命中</button>
      </template>
    </template>
    <template v-if="panel==='收藏与书签'">
      <small v-if="!active.filePath">保存文档后即可收藏和标记</small>
      <template v-else>
        <button @click="toggleFavorite">{{ favorite()?'取消收藏':'收藏当前文件' }}</button>
        <button @click="addBookmark">添加段落书签</button>
      </template>
      <small role="status">{{ message }}</small>
      <div v-for="(item,i) in places" :key="i" class="place">
        <button class="saved-place" :title="item.path" @click="emit('jump',item)">
          {{ item.line?'¶':'★' }} {{ item.name }}<small>{{ item.anchor?.slice(0,64) }}</small><small>{{ displayPath(item.path) }}</small>
        </button>
        <button @click="remove(item)" :aria-label="item.line?'删除书签':'删除收藏'">×</button>
      </div>
    </template>
  </section>
</template>
<style scoped>
.tools { border-bottom:1px solid var(--border); padding-bottom:6px; margin-bottom:6px }
nav,.place { display:flex; align-items:center; flex-wrap:wrap }
nav { gap:2px }
button { font-size:13px; min-height:36px; text-align:left; padding:6px; border-radius:7px; overflow-wrap:anywhere }
nav button { flex:1; text-align:center; padding:4px 0 }
button:hover,button[aria-pressed=true] { background:var(--accent); color:var(--accent-border) }
button:disabled,small { color:var(--muted) }
input { margin-top:8px; width:100%; box-sizing:border-box; font-size:16px; padding:7px; color:var(--fg); background:var(--input-bg); border:1px solid var(--border); border-radius:7px }
.workspace-hit { width:100% }
small { display:block; font-size:12px; overflow-wrap:anywhere; line-height:1.5 }
.saved-place { flex:1; min-width:0 }
.saved-place small:last-child { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; direction:rtl }
@media(max-width:790px) { button { min-height:44px } }
</style>
