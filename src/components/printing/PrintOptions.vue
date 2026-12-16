<script setup lang="ts">
import type {
  PdfPrintOptions,
  PaperSupportHint,
  PrinterTray,
} from "@shared/printing";
import { DEFAULT_AUTO_TRAY } from "@shared/printing";
defineProps<{
  modelValue: PdfPrintOptions;
  busy: boolean;
  paperHint?: PaperSupportHint | null;
  trays?: PrinterTray[];
}>();
</script>
<template>
  <div class="print-options">
    <label
      >纸张<select
        v-model="modelValue.paper"
        aria-label="打印纸张"
        :disabled="busy"
      >
        <option
          v-for="size in ['A3', 'A4', 'A5', 'A6', 'Letter', 'Legal']"
          :key="size"
        >
          {{ size }}
        </option>
      </select></label
    ><label
      >方向<select v-model="modelValue.landscape" :disabled="busy">
        <option :value="false">纵向</option>
        <option :value="true">横向</option>
      </select></label
    ><label
      >份数<input
        v-model.number="modelValue.copies"
        type="number"
        min="1"
        max="99"
        :disabled="busy" /></label
    ><label
      >单双面<select v-model="modelValue.duplex" :disabled="busy">
        <option value="simplex">单面</option>
        <option value="longEdge">双面（长边翻转）</option>
        <option value="shortEdge">双面（短边翻转）</option>
      </select></label
    ><label
      >颜色<select v-model="modelValue.color" :disabled="busy">
        <option :value="true">彩色</option>
        <option :value="false">黑白</option>
      </select></label
    ><label
      >缩放<select v-model="modelValue.scale" :disabled="busy">
        <option value="fit">适合纸张</option>
        <option value="actual">实际大小（100%）</option>
        <option value="shrink">仅缩小（不放大）</option>
      </select></label
    ><label
      >页序<select v-model="modelValue.pageOrder" :disabled="busy">
        <option value="forward">顺序</option>
        <option value="reverse">逆序</option>
        <option value="odd">仅奇数页</option>
        <option value="even">仅偶数页</option>
      </select></label
    ><label
      >纸盒<select
        v-model="modelValue.tray"
        aria-label="打印纸盒"
        :disabled="busy"
      >
        <option
          v-for="tray in trays?.length ? trays : [DEFAULT_AUTO_TRAY]"
          :key="tray.key"
          :value="tray.key"
        >
          {{ tray.name }}{{ tray.loadedPaper ? `（已装 ${tray.loadedPaper}）` : "" }}
        </option>
      </select></label
    ><label class="print-range"
      >页码范围<input
        v-model="modelValue.range"
        placeholder="留空打印全部，例如 1-3,5"
        :disabled="busy"
      /><small
        >仅用于此文件；留空表示全部页。页序在范围筛选之后应用。</small
      ></label
    ><label class="print-system-dialog"
      ><input
        v-model="modelValue.useSystemDialog"
        type="checkbox"
        :disabled="busy"
      /><span>使用系统打印对话框（手动确认纸张、纸盒或驱动高级选项）</span></label
    ><p
      v-if="paperHint"
      class="paper-hint"
      :class="paperHint.level"
      role="status"
      :aria-label="paperHint.text"
    >
      {{ paperHint.text }}
    </p>
  </div>
</template>
