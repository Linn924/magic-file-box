import { defineAsyncComponent } from "vue";
import type { PreviewModule } from "@/modules/types";
import {codeExtensions} from '@shared/codeFormats';
export default {
  id: "text",
  toolbar: defineAsyncComponent(() => import("@/components/printing/FilePrintButton.vue")),
  extensions: [
    "txt",
    "text",
    "json",
    "md",
    "log",
    "xml",
    "js",
    "ts",
    "css",
    "ini",
    "yaml",
    "yml",
    "toml",
    ...codeExtensions,
  ],
  component: defineAsyncComponent(() => import("./index.vue")),
  sourceComponent: defineAsyncComponent(() => import('./components/LargeTextPreview.vue')),
  closeFile: async (id: string) => {
    (await import('./core/syntaxClient')).releaseSyntax(id);
  },
} satisfies PreviewModule;
