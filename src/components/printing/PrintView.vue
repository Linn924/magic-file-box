<script setup lang="ts">
import {onMounted, onBeforeUnmount, ref} from 'vue';
import type {PrintRenderer, PrintRenderContext} from '@/types/printing';
const host = ref<HTMLElement>();
let disposed = false;
let renderer: PrintRenderer | undefined;
let jobToken: string | undefined;
let rasterCleanup: (() => void) | undefined;

async function rasterizePdfForNativePrint(req: {
  token: string;
  pdfBytes: Uint8Array;
  dpi: number;
}) {
  if (disposed || req.token !== jobToken) return;
  let loading: ReturnType<(typeof import("pdfjs-dist"))["getDocument"]> | undefined;
  const canvas = document.createElement("canvas");
  try {
    const { getDocument, GlobalWorkerOptions } = await import("pdfjs-dist");
    const workerModule = await import("pdfjs-dist/build/pdf.worker.min.mjs?url");
    GlobalWorkerOptions.workerSrc = workerModule.default;
    const base = new URL("./pdf-assets/", location.href).href;
    loading = getDocument({
      data: req.pdfBytes,
      cMapUrl: base + "cmaps/",
      cMapPacked: true,
      standardFontDataUrl: base + "standard_fonts/",
      wasmUrl: base + "wasm/",
      useSystemFonts: true,
    });
    const pdf = await loading.promise;
    const scale = Math.max(72, Math.min(300, req.dpi || 200)) / 72;
    for (let i = 1; i <= pdf.numPages; i++) {
      if (disposed) {
        await window.localPreview.printRasterDone(req.token, 0, "cancelled");
        return;
      }
      const page = await pdf.getPage(i);
      const viewport = page.getViewport({ scale });
      canvas.width = Math.max(1, Math.round(viewport.width));
      canvas.height = Math.max(1, Math.round(viewport.height));
      const ctx = canvas.getContext("2d");
      if (ctx) {
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
      }
      await page.render({ canvas, viewport, intent: "print" }).promise;
      page.cleanup();
      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, "image/png"),
      );
      canvas.width = 0;
      canvas.height = 0;
      if (!blob) throw Error("无法生成打印页面图像。");
      const bytes = new Uint8Array(await blob.arrayBuffer());
      await window.localPreview.printRasterPage(req.token, i - 1, bytes);
    }
    if (!disposed) {
      await window.localPreview.printRasterDone(req.token, pdf.numPages);
    }
  } catch (error) {
    if (!disposed) {
      await window.localPreview.printRasterDone(
        req.token,
        0,
        error instanceof Error ? error.message : String(error),
      );
    }
  } finally {
    canvas.width = 0;
    canvas.height = 0;
    if (loading) await loading.destroy().catch(() => {});
  }
}

onMounted(async () => {
  rasterCleanup = window.localPreview.onPrintRasterize((req) => {
    void rasterizePdfForNativePrint(req);
  });
  try {
    const job = await window.localPreview.consumePrint();
    jobToken = job.token;
    if(disposed || !host.value) return;
    host.value.dataset.jobToken = jobToken;
    const context: PrintRenderContext = {
      host: host.value,
      isDisposed: () => disposed,
      ready: () => window.localPreview.printReady(undefined, jobToken),
    };
    const create = job.file.ext === 'pdf'
      ? (await import('@/modules/pdf/printing')).createPdfPrintRenderer
      : job.file.ext === 'docx'
        ? (await import('@/modules/word/printing')).createWordPrintRenderer
        : (await import('@/modules/image/printing')).createImagePrintRenderer;
    if(disposed) return;
    renderer = create(context);
    await renderer.render(job);
  } catch(error) {
    if(!disposed) await window.localPreview.printReady(error instanceof Error ? error.message : String(error), jobToken);
  }
});
onBeforeUnmount(() => {
  disposed = true;
  rasterCleanup?.();
  renderer?.dispose();
  host.value?.replaceChildren();
});
</script>
<template><div ref="host" class="pdf-print-document"></div></template>
