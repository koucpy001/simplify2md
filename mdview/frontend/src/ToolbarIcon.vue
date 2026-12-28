<script setup lang="ts">
const icons = {
  open: 'M2 19V5h7l2 3h9v3 M2 19l3-8h17l-3 8Z',
  save: 'M4 3h12l5 5v13H3V3Z M8 3v6h8V3 M7 21v-8h10v8',
  saveAs: 'M12 20H3V4h12l4 4v3M8 4v5h6V4M14 17h8m-4-4v8',
  find: 'M16.5 9.75a6.75 6.75 0 1 1-13.5 0a6.75 6.75 0 1 1 13.5 0 M15 15l6 6',
  edit: 'M4 16L16 4Q17 3 18 4L20 6Q21 7 20 8L8 20L3 21Z M14 6l4 4',
  split: 'M3 4H21V20H3Z M12 4v16',
  preview: 'M2 12Q12 -3 22 12Q12 27 2 12Z M15 12a3 3 0 1 1-6 0a3 3 0 1 1 6 0',
  outline: 'M3 5h2M9 5h12M3 12h2M9 12h12M3 19h2M9 19h12',
  dark: 'M21 14A9 9 0 0 1 10 3A9 9 0 1 0 21 14Z',
  light: 'M16 12a4 4 0 1 1-8 0a4 4 0 1 1 8 0M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1 1m12 12l1 1M5 19l1-1M18 6l1-1',
  more: 'M5 12h.1M12 12h.1M19 12h.1',
  down: 'M6 9l6 6 6-6',
  up: 'M6 15l6-6 6 6',
  ok: 'M4 12l5 5L20 6',
  close: 'M5 5l14 14M5 19L19 5',
  update: 'M4 11a8 8 0 1 1 2 6M4 4v7h7',
  export: 'M12 3v12m-5-5l5 5l5-5M4 19h16',
}
defineProps<{ name: keyof typeof icons }>()
</script>

<template>
  <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    :stroke-width="name === 'more' ? 3.4 : 1.75" stroke-linejoin="round" stroke-linecap="round">
    <path :d="icons[name]" />
  </svg>
</template>
