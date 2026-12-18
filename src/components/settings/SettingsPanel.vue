<script setup lang="ts">
import '@/styles/components/settings.css';
import type { Settings } from "@shared/contracts";
import UpdateCenter from '@/components/updates/UpdateCenter.vue';
import ToolbarIcon from '@/components/ui/ToolbarIcon.vue';
import {onBeforeUnmount, onMounted, ref} from 'vue';
defineProps<{ settings: Settings }>();
const emit = defineEmits<{ close: []; change: [value: Partial<Settings>]; manageLanguageMappings: [] }>();
const groups = [
  {id: 'appearance', label: '外观'},
  {id: 'windows', label: '窗口与文件'},
  {id: 'updates', label: '软件更新'},
] as const;
type GroupId = typeof groups[number]['id'];
const content = ref<HTMLElement>();
const activeGroup = ref<GroupId>('appearance');
let resizeObserver: ResizeObserver | undefined;

function updateActiveGroup() {
  const scroller = content.value;
  if (!scroller) return;
  const top = scroller.getBoundingClientRect().top + parseFloat(getComputedStyle(scroller).paddingTop) + 4;
  let current: GroupId = 'appearance';
  for (const group of groups) {
    const section = scroller.querySelector<HTMLElement>('#settings-' + group.id);
    if (section && section.getBoundingClientRect().top <= top) current = group.id;
    else break;
  }
  activeGroup.value = current;
}

function navigate(id: GroupId) {
  const scroller = content.value;
  const section = scroller?.querySelector<HTMLElement>('#settings-' + id);
  if (!scroller || !section) return;
  const top = scroller.scrollTop + section.getBoundingClientRect().top - scroller.getBoundingClientRect().top
    - parseFloat(getComputedStyle(scroller).paddingTop);
  scroller.scrollTo({top, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth'});
}

onMounted(() => {
  if (!content.value) return;
  resizeObserver = new ResizeObserver(updateActiveGroup);
  resizeObserver.observe(content.value);
  content.value.querySelectorAll('.settings-group').forEach(section => resizeObserver!.observe(section));
  updateActiveGroup();
});
onBeforeUnmount(() => resizeObserver?.disconnect());
</script>
<template>
  <div class="modal-backdrop" @click.self="emit('close')">
    <section
      class="settings-panel"
      role="dialog"
      aria-modal="true"
      aria-label="设置"
    >
      <header>
        <h2>设置</h2>
        <button type="button" aria-label="关闭设置" @click="emit('close')"><ToolbarIcon name="cancel" /></button>
      </header>
      <div class="settings-layout">
        <nav class="settings-nav" aria-label="设置分组">
          <button v-for="group in groups" :key="group.id" type="button"
            :aria-controls="'settings-' + group.id"
            :aria-current="activeGroup === group.id ? 'location' : undefined"
            @click="navigate(group.id)">{{ group.label }}</button>
        </nav>
        <div ref="content" class="settings-content" tabindex="0" aria-label="全部设置" @scroll.passive="updateActiveGroup">
          <section id="settings-appearance" class="settings-group" aria-labelledby="settings-appearance-title">
            <h3 id="settings-appearance-title">外观</h3>
            <div class="setting-row">
              <label for="theme">主题</label
              ><select
                id="theme"
                :value="settings.theme"
                @change="
                  emit('change', {
                    theme: ($event.target as HTMLSelectElement)
                      .value as Settings['theme'],
                  })
                "
              >
                <option value="light">白天</option>
                <option value="dark">黑夜</option>
                <option value="system">跟随系统</option>
              </select>
            </div>
            <div class="setting-row">
              <label for="soft-dark-paper">黑夜模式柔化文档纸面</label
              ><input
                id="soft-dark-paper"
                type="checkbox"
                :checked="settings.softDarkPaper"
                aria-describedby="soft-dark-paper-help"
                @change="
                  emit('change', {
                    softDarkPaper: ($event.target as HTMLInputElement).checked,
                  })
                "
              />
            </div>
            <p id="soft-dark-paper-help" class="settings-help">黑夜模式下轻度降低 PDF、Word、PPT 纸张与 Excel 未着色单元格亮度，保留原有彩色填充与打印原色。</p>
            <div class="setting-row">
              <label for="code-preset">代码高亮预设</label>
              <select id="code-preset" :value="settings.codePreset"
                @change="emit('change', {codePreset: ($event.target as HTMLSelectElement).value as Settings['codePreset']})">
                <option value="default">默认</option>
                <option value="soft">柔和</option>
                <option value="contrast">高对比</option>
              </select>
            </div>
          </section>
          <section id="settings-windows" class="settings-group" aria-labelledby="settings-windows-title">
            <h3 id="settings-windows-title">窗口与文件</h3>
            <div class="setting-row">
              <label for="open-home-action">打开文件后隐藏首页</label>
              <input type="checkbox" id="open-home-action" :checked="settings.openHomeAction === 'tray'"
                @change="emit('change',{openHomeAction: ($event.target as HTMLInputElement).checked ? 'tray' : 'keep'})" />
            </div>
            <div class="setting-row">
              <label for="close-action">关闭首页时隐藏到托盘</label>
              <input type="checkbox" id="close-action" :checked="settings.closeAction === 'tray'" aria-describedby="close-help"
                @change="emit('change',{closeAction: ($event.target as HTMLInputElement).checked ? 'tray' : 'quit'})" />
            </div>
            <p id="close-help" class="settings-help">关闭此选项后，关闭首页将退出软件并关闭所有预览窗口。</p>
            <div class="setting-row">
              <label for="multi-mode">同时打开多个文件</label
              ><select
                id="multi-mode"
                :value="settings.multiFileMode"
                @change="
                  emit('change', {
                    multiFileMode: ($event.target as HTMLSelectElement)
                      .value as Settings['multiFileMode'],
                  })
                "
              >
                <option value="tabs">一个窗口，标签切换</option>
                <option value="windows">每个文件一个窗口</option>
              </select>
            </div>
            <div class="setting-row">
              <label for="language-mapping-manage">语言映射</label>
              <button id="language-mapping-manage" type="button" @click="emit('manageLanguageMappings')">管理规则</button>
            </div>
            <div class="setting-row">
              <label for="default-zoom">新文件默认缩放</label
              ><select
                id="default-zoom"
                :value="settings.defaultZoom"
                @change="
                  emit('change', {
                    defaultZoom: Number(($event.target as HTMLSelectElement).value),
                  })
                "
              >
                <option
                  v-for="value in [50, 75, 100, 125, 150, 200]"
                  :key="value"
                  :value="value"
                >
                  {{ value }}%{{ value === 100 ? "（适配）" : "" }}
                </option>
              </select>
            </div>
            <div class="setting-row">
              <label for="maximize">预览窗口默认最大化</label
              ><input
                id="maximize"
                type="checkbox"
                :checked="settings.maximizePreview"
                @change="
                  emit('change', {
                    maximizePreview: ($event.target as HTMLInputElement).checked,
                  })
                "
              />
            </div>
          </section>
          <section id="settings-updates" class="settings-group" aria-label="软件更新">
            <UpdateCenter/>
            <div class="setting-row"><label for="check-updates">启动时检查新版本</label><input id="check-updates" type="checkbox" :checked="settings.checkUpdatesOnStart" @change="emit('change',{checkUpdatesOnStart:($event.target as HTMLInputElement).checked})"/></div>
          </section>
        </div>
      </div>
      <footer class="settings-footer"><p class="settings-help">设置自动保存。文件和预览记录不会保存。</p></footer>
    </section>
  </div>
</template>
