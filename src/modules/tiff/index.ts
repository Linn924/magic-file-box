import { defineAsyncComponent } from "vue";
import type { PreviewModule } from "@/modules/types";

export default {
  pageFit: true,
  id: "tiff",
  extensions: ["tif", "tiff"],
  toolbar: defineAsyncComponent(
    () => import("@/components/printing/FilePrintButton.vue"),
  ),
  component: defineAsyncComponent(() => import("./index.vue")),
} satisfies PreviewModule;
