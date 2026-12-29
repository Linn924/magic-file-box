import { defineAsyncComponent } from "vue";
import type { PreviewModule } from "@/modules/types";

export default {
  id: "zip",
  extensions: ["zip"],
  component: defineAsyncComponent(() => import("./index.vue")),
} satisfies PreviewModule;
