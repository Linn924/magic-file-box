import { defineAsyncComponent } from "vue";
import type { PreviewModule } from "@/modules/types";

export default {
  pageFit: true,
  id: "ofd",
  extensions: ["ofd"],
  toolbar: defineAsyncComponent(
    () => import("@/components/printing/FilePrintButton.vue"),
  ),
  component: defineAsyncComponent(() => import("./index.vue")),
} satisfies PreviewModule;
