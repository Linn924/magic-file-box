import { defineAsyncComponent } from "vue";
import type { PreviewModule } from "@/modules/types";
export default {
  id: "excel",
  toolbar: defineAsyncComponent(() => import("@/components/printing/FilePrintButton.vue")),
  extensions: ["xlsx", "xls", "csv", "tsv"],
  component: defineAsyncComponent(() => import("./index.vue")),
  sourceComponent: defineAsyncComponent(() => import('./components/LargeWorkbookPreview.vue')),
} satisfies PreviewModule;
