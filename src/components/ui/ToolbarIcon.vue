<script setup lang="ts">
defineProps<{name:string}>();
const paths:Record<string,string>={
  settings:'M6.5 1.5h3l.4 1.8 1.1.6 1.8-.5L14.3 6l-1.4 1.3v1.4l1.4 1.3-1.5 2.6-1.8-.5-1.1.6-.4 1.8h-3l-.4-1.8-1.1-.6-1.8.5L1.7 10l1.4-1.3V7.3L1.7 6l1.5-2.6 1.8.5 1.1-.6.4-1.8ZM10.3 8a2.3 2.3 0 1 1-4.6 0 2.3 2.3 0 0 1 4.6 0',
  sun:'M8 5a3 3 0 1 1 0 6 3 3 0 0 1 0-6ZM8 1.5v1.5M8 13v1.5M1.5 8H3M13 8h1.5M3.4 3.4l1.1 1.1M11.5 11.5l1.1 1.1M12.6 3.4l-1.1 1.1M4.5 11.5l-1.1 1.1',
  moon:'M12.5 9.8A5.2 5.2 0 1 1 6.2 3.5a4.1 4.1 0 0 0 6.3 6.3Z',
  search:'M11 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0M10 10l4 4',
  rotate:'M13 8A5 5 0 1 1 11 4M13 2v4h-4',
  reset:'M13 8A5 5 0 1 1 11 4M13 2v4h-4M6 8h4',
  print:'M4 6V2h8v4M4 11H2V6h12v5h-2M4 9h8v5H4V9M11 7h1',
  fullscreen:'M2 6V2h4M10 2h4v4M14 10v4h-4M6 14H2v-4',
  presentation:'M2 3h12v8H2V3M8 11v3M5 14h6M6 5l4 2-4 2V5',
  navigation:'M2 3h12v10H2V3M6 3v10M8 5h4M8 8h4M8 11h4',
  note:'M3 2h10v9l-3 3H3V2M10 14v-3h3M5 5h6M5 8h4',
  original:'M2 2h12v12H2V2M5 5v6M9 5v6M4 5h1M8 5h1',
  plus:'M3 8h10M8 3v10',
  minus:'M3 8h10',
  lines:'M6 3h8M6 8h8M6 13h8M2 2h1v3M2 7h2l-2 2h2M2 12h2v2H2',
  case:'M2 12l3-8 3 8M3 9h4M13 8a2 2 0 1 0 0 4V8M13 12h1',
  up:'m4 10 4-4 4 4',
  down:'m4 6 4 4 4-4',
  preview:'M1.5 8s2.5-4 6.5-4 6.5 4 6.5 4-2.5 4-6.5 4-6.5-4-6.5-4ZM10 8a2 2 0 1 1-4 0 2 2 0 0 1 4 0',
  copy:'M6 5h8v9H6V5ZM10 5V2H2v9h4',
  code:'m5 4-4 4 4 4M11 4l4 4-4 4M9 2 7 14',
  clear:'m2 9 6-6 6 6-5 5H7L2 9ZM5 6l6 6M9 14h5',
  check:'m3 8 3 3 7-7',
  cancel:'m4 4 8 8M12 4l-8 8',
  jump:'M2 8h10M8 4l4 4-4 4M14 3v10',
  more:'M3 8h.1M8 8h.1M13 8h.1',
  expand:'M4 6l4 4 4-4',
  pipette:'m3 10 6-6 3 3-6 6H3v-3ZM8 3l5 5M10 2l4 4M3 13l-1 1',
};
</script>
<template><svg class="tool-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" :stroke-width="name==='more'?3:1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path :d="paths[name]||paths.more" /></svg></template>
