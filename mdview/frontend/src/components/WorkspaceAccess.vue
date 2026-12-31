<script setup lang="ts">
import { ref } from 'vue'
import { ListWorkspace, PickWorkspace } from '@bridge'

import type { WorkspaceEntry } from '../lib/bridge.types'
const emit = defineEmits<{ selected: [root: string, items: WorkspaceEntry[]] }>()
const visible = defineModel<boolean>({ required: true })
const root = ref('')
const busy = ref(false)
const error = ref('')
const result = ref('')

async function check(pick: boolean) {
  if (busy.value) return
  busy.value = true
  try {
    if (pick) {
      const selected = await PickWorkspace()
      if (!selected) return
      root.value = selected
    }
    error.value = result.value = ''
    const items = await ListWorkspace(root.value, '')
    emit('selected', root.value, items)
    const files = items.filter(item => !item.directory).length
    result.value = `当前目录可读取，共 ${files} 个 Markdown 文件、${items.length - files} 个子目录。`
  } catch (e) {
    const message = String(e)
    if (/cancelled/i.test(message)) return
    result.value = ''
    error.value = (/workspace-permission/.test(message) ? '目录授权已失效，请重新授权。'
      : /workspace-unsupported/.test(message) ? '此文件提供程序不支持工作区。'
      : '无法读取目录，请检查目录位置及访问权限。') + '仍可单独打开文件。'
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <div v-if="visible" class="modal-mask" @click.self="visible = false">
    <div class="modal" role="dialog" aria-modal="true" aria-label="工作区授权">
      <div class="modal-title">工作区授权</div>
      <div class="modal-body">仅检查所选文件夹的第一层，不读取文档正文或修改文件。Android 会保留目录读取授权。</div>
      <div v-if="root" class="modal-body" style="overflow-wrap: anywhere">{{ root }}</div>
      <div v-if="busy" role="status">正在检查目录…</div>
      <div v-else-if="error" class="workspace-error" role="alert">{{ error }}</div>
      <div v-else role="status">{{ result }}</div>
      <div class="modal-actions">
        <button :disabled="busy" @click="check(true)">选择文件夹</button>
        <button v-if="root" :disabled="busy" @click="check(false)">重新检查</button>
        <button @click="visible = false">完成</button>
      </div>
    </div>
  </div>
</template>
