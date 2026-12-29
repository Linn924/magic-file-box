<script setup lang="ts">
import {ref, toRef, nextTick} from 'vue';
import ToolbarIcon from '@/components/ui/ToolbarIcon.vue';
import {useTabStrip} from '@/composables/useTabStrip';
import type {PreviewFile} from '@shared/files';
import type {TabStripHandle} from './types';
const props = defineProps<{
  files: PreviewFile[];
  active: string;
  secondary?: string;
  focusedPane?: "primary" | "secondary";
}>();
const emit = defineEmits<{
  select: [id: string]; close: [id: string]; open: []; settings: [];
  toggleSplit: []; swapSplit: [];
  startDrag: [event: DragEvent, id: string]; endDrag: [];
  dropTab: [event: DragEvent, id: string]; wheel: [event: WheelEvent];
}>();
const tabsNav = ref<HTMLElement>();
const tabbar = ref<HTMLElement>();
const {overflow: tabsOverflow} = useTabStrip(tabbar, tabsNav, toRef(props, 'files'), () => {void alignActiveTab('nearest');});
async function alignActiveTab(mode: "center" | "nearest" = "nearest") {
  await nextTick();
  const bar = tabsNav.value;
  if (!bar) return;
  const tabs = Array.from(bar.querySelectorAll<HTMLElement>(".tab"));
  const index = tabs.findIndex((el) => el.classList.contains("active"));
  if (index < 0) return;
  const tab = tabs[index];
  const barRect = bar.getBoundingClientRect();
  const origin = barRect.left + bar.clientLeft;
  const leftOf = (el: HTMLElement) => el.getBoundingClientRect().left - origin + bar.scrollLeft;
  const rightOf = (el: HTMLElement) => leftOf(el) + el.getBoundingClientRect().width;
  const maxScroll = Math.max(0, bar.scrollWidth - bar.clientWidth);
  const clamp = (value: number) => Math.max(0, Math.min(maxScroll, Math.round(value)));

  const tabLeft = leftOf(tab);
  const tabRight = rightOf(tab);
  if (mode === "center") {
    const left = tabLeft + (tabRight - tabLeft) / 2 - bar.clientWidth / 2;
    bar.scrollTo({ left: clamp(left), behavior: "smooth" });
    return;
  }

  const viewLeft = bar.scrollLeft;
  const viewRight = viewLeft + bar.clientWidth;
  const prev = tabs[index - 1];
  const next = tabs[index + 1];
  const prevHidden = !!prev && leftOf(prev) < viewLeft - 1;
  const nextHidden = !!next && rightOf(next) > viewRight + 1;
  const isVisualLeftmost = !prev || leftOf(prev) < viewLeft + 4;
  const isVisualRightmost = !next || rightOf(next) > viewRight - 4;

  let target: number | undefined;
  if (isVisualLeftmost && prevHidden && prev) {
    const candidate = clamp(leftOf(prev));
    target = tabRight <= candidate + bar.clientWidth + 1 ? candidate : clamp(tabLeft);
  } else if (isVisualRightmost && nextHidden && next) {
    const candidate = clamp(rightOf(next) - bar.clientWidth);
    target = tabLeft >= candidate - 1 ? candidate : clamp(tabRight - bar.clientWidth);
  } else if (tabLeft < viewLeft) {
    target = clamp(tabLeft);
  } else if (tabRight > viewRight) {
    target = clamp(tabRight - bar.clientWidth);
  }

  if (target !== undefined && Math.abs(target - viewLeft) > 0.5) {
    bar.scrollTo({ left: target, behavior: "smooth" });
  }
}

defineExpose<TabStripHandle>({align: alignActiveTab});
</script>
<template>
<div v-if="files.length" ref="tabbar" class="tabbar" :class="{'has-overflow':tabsOverflow}"><nav
        v-if="files.length"
        ref="tabsNav"
        class="tabs"
        aria-label="文件标签"
        title="点击标签切换；在标签上滚动滚轮也可切换文件"
        @wheel.prevent="emit('wheel', $event)"
      >
        <div
          v-for="file in files"
          :key="file.id"
          class="tab"
          :class="{
            active: secondary
              ? (focusedPane === 'secondary' ? file.id === secondary : file.id === active)
              : file.id === active,
            'split-peer': Boolean(secondary) && (focusedPane === 'secondary' ? file.id === active : file.id === secondary),
          }"
          draggable="true"
          role="button"
          tabindex="0"
          :aria-label="file.name"
          :title="file.name"
          @click="emit('select', file.id)"
          @keydown.enter.prevent="emit('select', file.id)"
          @keydown.space.prevent="emit('select', file.id)"
          @dragstart="emit('startDrag', $event, file.id)"
          @dragend="emit('endDrag')"
          @dragover.prevent
          @drop.stop.prevent="emit('dropTab', $event, file.id)"
        >
          <i class="dot" :class="{ img: ['png','jpg','jpeg','webp','gif','bmp','svg','tif','tiff'].includes(file.ext) }" aria-hidden="true"></i>
          <span v-if="secondary && (file.id === active || file.id === secondary)" class="tab-pane-tag">{{ file.id === active ? '左' : '右' }}</span>
          <span class="tab-name">{{ file.name }}</span>
          <button
            type="button"
            class="tab-close"
            :aria-label="'关闭 ' + file.name"
            title="关闭"
            @click.stop="emit('close', file.id)"
          >
            <ToolbarIcon name="cancel" />
          </button>
        </div>
        <button
          v-if="!tabsOverflow"
          type="button"
          class="tab-add-file"
          title="打开文件（Ctrl+O）"
          aria-label="打开文件"
          @click="emit('open')"
        >
          <ToolbarIcon name="plus" />
        </button>
      </nav>
      <span class="tab-actions">
        <button v-if="tabsOverflow" type="button" class="tab-add-file" title="打开文件（Ctrl+O）" aria-label="打开文件" @click="emit('open')"><ToolbarIcon name="plus" /></button>
        <button
          v-if="secondary"
          type="button"
          class="tab-action-icon split-swap-button"
          aria-label="互换左右分屏"
          title="互换左右分屏"
          @click="emit('swapSplit')"
        >
          <ToolbarIcon name="swap" />
        </button>
        <button
          v-if="files.length >= 2"
          type="button"
          class="tab-action-icon split-view-toggle"
          :class="{ 'is-active': Boolean(secondary) }"
          :aria-pressed="Boolean(secondary)"
          :aria-label="secondary ? '退出分屏对照' : '左右分屏对照'"
          :title="secondary ? '退出分屏对照（Ctrl+\\）' : '左右分屏对照（Ctrl+\\）'"
          @click="emit('toggleSplit')"
        >
          <ToolbarIcon name="split" />
        </button>
        <button
          type="button"
          class="settings-button tab-settings"
          aria-label="设置"
          title="设置"
          @click="emit('settings')"
        >
          <ToolbarIcon name="settings" />
        </button>
      </span></div>
</template>
