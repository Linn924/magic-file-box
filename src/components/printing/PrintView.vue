<script setup lang="ts">
import { onMounted, onBeforeUnmount, ref } from "vue";
import { PRINTABLE_EXCEL_EXTS, PRINTABLE_IMAGE_EXTS, PRINTABLE_TIFF_EXTS } from "@shared/printing";
import type { PrintRenderer, PrintRenderContext } from "@/types/printing";
const host = ref<HTMLElement>();
let disposed = false;
let renderer: PrintRenderer | undefined;
let jobToken: string | undefined;

onMounted(async () => {
  try {
    const job = await window.localPreview.consumePrint();
    jobToken = job.token;
    if (disposed || !host.value) return;
    host.value.dataset.jobToken = jobToken;
    const context: PrintRenderContext = {
      host: host.value,
      isDisposed: () => disposed,
      ready: () => window.localPreview.printReady(undefined, jobToken),
    };
    const ext = String(job.file.ext || "").toLowerCase();
    const create =
      ext === "pdf"
        ? (await import("@/modules/pdf/printing")).createPdfPrintRenderer
        : ext === "ofd"
          ? (await import("@/modules/ofd/printing")).createOfdPrintRenderer
          : ext === "docx"
            ? (await import("@/modules/word/printing")).createWordPrintRenderer
            : PRINTABLE_EXCEL_EXTS.has(ext)
              ? (await import("@/modules/excel/printing")).createExcelPrintRenderer
              : PRINTABLE_TIFF_EXTS.has(ext)
                ? (await import("@/modules/tiff/printing")).createTiffPrintRenderer
                : PRINTABLE_IMAGE_EXTS.has(ext)
                  ? (await import("@/modules/image/printing")).createImagePrintRenderer
                  : (await import("@/modules/text/printing")).createTextPrintRenderer;
    if (disposed) return;
    renderer = create(context);
    await renderer.render(job);
  } catch (error) {
    if (!disposed) {
      await window.localPreview.printReady(
        error instanceof Error ? error.message : String(error),
        jobToken,
      );
    }
  }
});
onBeforeUnmount(() => {
  disposed = true;
  renderer?.dispose();
  host.value?.replaceChildren();
});
</script>
<template><div ref="host" class="pdf-print-document"></div></template>
