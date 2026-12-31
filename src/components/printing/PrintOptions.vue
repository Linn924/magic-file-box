<script setup lang="ts">
import { computed, ref, watch } from "vue";
import type { PdfPrintOptions, PrinterTray, PrintPagesPerSheet, PrintPaperSize } from "@shared/printing";
import { DEFAULT_AUTO_TRAY } from "@shared/printing";
import { selectPrintLandscape, selectPrintPaper } from "./usePrintQueue";

const props = defineProps<{
  modelValue: PdfPrintOptions;
  busy: boolean;
  trayLoading: boolean;
  adjusted?: {color:boolean;duplex:boolean};
  trays?: PrinterTray[];
  hideTray?: boolean;
  autoMatchedTrayName?: string;
  supportsColor?: boolean;
  supportsDuplex?: boolean;
  moreOpen: boolean;
}>();

const emit = defineEmits<{
  "update:moreOpen": [value: boolean];
  feedback: [message: string, tone?: "info" | "success" | "warn"];
}>();

const customRange = ref(Boolean(props.modelValue.range));

watch(
  () => props.modelValue,
  (opts) => {
    customRange.value = Boolean(opts.range);
  },
);

watch(
  () => props.modelValue.range,
  (val) => {
    if (val) customRange.value = true;
  },
);

const trayList = computed(() =>
  props.trays?.length ? props.trays : [DEFAULT_AUTO_TRAY],
);

const scaleText = computed(
  () =>
    ({
      fit: "适合纸张",
      actual: "实际大小",
      shrink: "仅缩小",
    })[props.modelValue.scale || "fit"] || "适合纸张",
);

const orderText = computed(
  () =>
    ({
      forward: "顺序",
      reverse: "逆序",
      odd: "奇数页",
      even: "偶数页",
    })[props.modelValue.pageOrder || "forward"] || "顺序",
);

const moreSummary = computed(() => {
  const nup = props.modelValue.pagesPerSheet || 1;
  const parts = [scaleText.value, orderText.value];
  if (nup > 1) parts.push(`${nup}合1`);
  if (props.modelValue.useSystemDialog) parts.push("系统对话框");
  return parts.join(" · ");
});

function onNupChange(event: Event) {
  const prevNup = props.modelValue.pagesPerSheet || 1;
  const val = Number((event.target as HTMLSelectElement).value);
  const nextNup = (val === 2 || val === 4 ? val : 1) as PrintPagesPerSheet;
  props.modelValue.pagesPerSheet = nextNup;
  if (nextNup > 1 && nextNup !== prevNup) {
    emit("feedback", `已开启 ${nextNup} 合 1 拼版，缩放将自动适配每格`, "info");
  }
}

function setCopies(next: number) {
  const clamped = Math.min(99, Math.max(1, Math.trunc(next || 1)));
  props.modelValue.copies = clamped;
}

function onCopiesInput(event: Event) {
  const input = event.target as HTMLInputElement;
  const raw = Number(input.value);
  if (!Number.isFinite(raw)) return;
  const trunc = Math.trunc(raw);
  setCopies(raw);
  if (trunc < 1 || trunc > 99) {
    input.value = String(props.modelValue.copies);
    emit("feedback", "份数范围为 1–99，已自动调整", "warn");
  }
}

function selectAllPages() {
  customRange.value = false;
  props.modelValue.range = "";
}

function selectCustomPages() {
  customRange.value = true;
}

function onPaperChange(event: Event) {
  const next = (event.target as HTMLSelectElement).value as PrintPaperSize;
  const autoDir = selectPrintPaper(props.modelValue, next);
  if (autoDir === "auto-landscape") {
    emit("feedback", "选择 A5 已自动切换为横向，可随时手动改回", "info");
  } else if (autoDir === "auto-portrait") {
    emit("feedback", "已恢复默认纵向", "info");
  }
}

function onSystemDialogChange() {
  if (props.modelValue.useSystemDialog) {
    emit("feedback", "打印时将弹出 Windows 系统打印对话框", "info");
  }
}

function trayOptionLabel(tray: PrinterTray) {
  if (tray.isAuto) {
    return props.autoMatchedTrayName
      ? `自动选择（将用 ${props.autoMatchedTrayName}）`
      : "自动选择";
  }
  return tray.loadedPaper
    ? `${tray.name}（已装 ${tray.loadedPaper}）`
    : tray.name;
}
</script>
<template>
  <div class="print-options">
    <div class="print-row-2" :class="{ 'single-col': hideTray }">
      <label class="print-field">
        <span class="print-field-label">纸张</span>
        <select
          :value="modelValue.paper"
          aria-label="打印纸张"
          :disabled="busy"
          @change="onPaperChange"
        >
          <option
            v-for="size in ['A3', 'A4', 'A5', 'A6', 'Letter', 'Legal']"
            :key="size"
            :value="size"
          >
            {{ size }}
          </option>
        </select>
      </label>

      <label v-if="!hideTray" class="print-field">
        <span class="print-field-label">纸盒</span>
        <select
          v-model="modelValue.tray"
          aria-label="打印纸盒"
          :disabled="busy || trayLoading"
        >
          <option
            v-for="tray in trayList"
            :key="tray.key"
            :value="tray.key"
          >
            {{ trayOptionLabel(tray) }}
          </option>
        </select>
      </label>
    </div>

    <div class="print-row-2">
      <div class="print-field">
        <span class="print-field-label">份数</span>
        <div class="print-stepper">
          <button
            type="button"
            class="stepper-btn"
            aria-label="减少份数"
            :disabled="busy || modelValue.copies <= 1"
            @click="setCopies(modelValue.copies - 1)"
          >
            −
          </button>
          <input
            :value="modelValue.copies"
            type="number"
            min="1"
            max="99"
            aria-label="份数"
            :disabled="busy"
            @input="onCopiesInput"
          />
          <button
            type="button"
            class="stepper-btn"
            aria-label="增加份数"
            :disabled="busy || modelValue.copies >= 99"
            @click="setCopies(modelValue.copies + 1)"
          >
            +
          </button>
        </div>
      </div>

      <div class="print-field">
        <span class="print-field-label">方向</span>
        <div class="print-seg" role="group" aria-label="方向">
          <button
            type="button"
            :class="{ active: !modelValue.landscape }"
            :aria-pressed="!modelValue.landscape"
            :disabled="busy"
            @click="selectPrintLandscape(modelValue, false)"
          >
            纵向
          </button>
          <button
            type="button"
            :class="{ active: modelValue.landscape }"
            :aria-pressed="modelValue.landscape"
            :disabled="busy"
            @click="selectPrintLandscape(modelValue, true)"
          >
            横向
          </button>
        </div>
      </div>
    </div>

    <div class="print-row-2">
      <div class="print-field">
        <span class="print-field-label print-label-split">颜色<span v-if="supportsColor === false" role="status" class="print-field-note">{{ adjusted?.color ? "不支持彩色，已改单色" : "仅支持黑白" }}</span></span>
        <div class="print-seg" role="group" aria-label="颜色">
          <button
            type="button"
            :class="{ active: modelValue.color }"
            :aria-pressed="modelValue.color"
            :disabled="busy || supportsColor === false"
            @click="modelValue.color = true"
          >
            彩色
          </button>
          <button
            type="button"
            :class="{ active: !modelValue.color }"
            :aria-pressed="!modelValue.color"
            :disabled="busy"
            @click="modelValue.color = false"
          >
            黑白
          </button>
        </div>
      </div>

      <label class="print-field">
        <span class="print-field-label print-label-split">
          <span>单双面</span>
          <span v-if="supportsDuplex === false" class="print-field-note" role="status">{{ adjusted?.duplex ? "不支持双面，已改单面" : "当前设备不支持" }}</span>
        </span>
        <select
          v-model="modelValue.duplex"
          aria-label="单双面"
          :disabled="busy || supportsDuplex === false"
        >
          <option value="simplex">单面</option>
          <option value="longEdge">双面（长边翻转）</option>
          <option value="shortEdge">双面（短边翻转）</option>
        </select>
      </label>
    </div>

    <div class="print-field print-range">
      <span class="print-field-label">页码</span>
      <div class="print-range-controls">
        <div class="print-seg print-range-seg" role="group" aria-label="页码模式">
          <button
            type="button"
            class="print-range-all"
            :class="{ active: !customRange }"
            :aria-pressed="!customRange"
            :disabled="busy"
            @click="selectAllPages"
          >
            全部页
          </button>
          <button
            type="button"
            class="print-range-custom"
            :class="{ active: customRange }"
            :aria-pressed="customRange"
            :disabled="busy"
            @click="selectCustomPages"
          >
            自定义
          </button>
        </div>
        <input
          v-if="customRange"
          v-model="modelValue.range"
          type="text"
          class="print-range-input"
          placeholder="例如 1-3, 5"
          aria-label="页码范围"
          :disabled="busy"
        />
      </div>
    </div>

    <div class="print-more-section">
      <button
        type="button"
        class="print-more-toggle"
        :aria-expanded="moreOpen"
        @click="emit('update:moreOpen', !moreOpen)"
      >
        <span class="print-more-title">
          <svg
            class="btn-icon more-chevron"
            :class="{ open: moreOpen }"
            viewBox="0 0 16 16"
            fill="none"
            stroke="currentColor"
            stroke-width="1.6"
            aria-hidden="true"
          >
            <path d="M6 4l4 4-4 4" stroke-linecap="round" stroke-linejoin="round" />
          </svg>
          <span>更多选项</span>
        </span>
        <span class="print-more-summary">{{ moreSummary }}</span>
      </button>

      <div v-if="moreOpen" class="print-more-panel">
        <div class="print-row-2">
          <label class="print-field">
            <span class="print-field-label">缩放</span>
            <select
              v-model="modelValue.scale"
              aria-label="打印缩放"
              :disabled="busy || (modelValue.pagesPerSheet || 1) > 1"
              :title="(modelValue.pagesPerSheet || 1) > 1 ? '多合一拼版自动适应每格尺寸' : undefined"
            >
              <option value="fit">适合纸张</option>
              <option value="actual">实际大小（100%）</option>
              <option value="shrink">仅缩小（不放大）</option>
            </select>
          </label>
          <label class="print-field">
            <span class="print-field-label">页序</span>
            <select
              v-model="modelValue.pageOrder"
              aria-label="打印页序"
              :disabled="busy"
            >
              <option value="forward">顺序</option>
              <option value="reverse">逆序</option>
              <option value="odd">仅奇数页</option>
              <option value="even">仅偶数页</option>
            </select>
          </label>
        </div>
        <label class="print-field">
          <span class="print-field-label">每页版数</span>
          <select
            :value="modelValue.pagesPerSheet || 1"
            aria-label="每页版数"
            :disabled="busy"
            @change="onNupChange"
          >
            <option :value="1">1 页/张（默认）</option>
            <option :value="2">2 合 1</option>
            <option :value="4">4 合 1</option>
          </select>
        </label>
        <label class="print-system-dialog">
          <input
            v-model="modelValue.useSystemDialog"
            type="checkbox"
            :disabled="busy"
            @change="onSystemDialogChange"
          />
          <span>使用系统打印对话框（手动确认纸张、纸盒或驱动高级选项）</span>
        </label>
      </div>
    </div>
  </div>
</template>
