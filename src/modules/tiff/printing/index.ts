import { paperSize } from "@shared/printing";
import { sheetStyle } from "@/utils/printStyles";
import type { PrintRenderContext, PrintRenderer } from "@/types/printing";
import { decodeTiffPage, parseTiffDocument } from "../core/decoder";

export function createTiffPrintRenderer(context: PrintRenderContext): PrintRenderer {
  const canvases: HTMLCanvasElement[] = [];

  async function render(job: Awaited<ReturnType<typeof window.localPreview.consumePrint>>) {
    const paper = paperSize(job.options);
    const doc = parseTiffDocument(job.file.bytes);
    if (context.isDisposed()) return;

    const style = document.createElement("style");
    style.textContent = sheetStyle(paper);
    context.host.append(style);

    for (let i = 0; i < doc.pages.length; i++) {
      if (context.isDisposed()) return;
      const decoded = await decodeTiffPage(doc, i);
      if (context.isDisposed()) return;
      const section = document.createElement("section");
      section.className = "print-sheet";
      const canvas = document.createElement("canvas");
      canvas.width = decoded.width;
      canvas.height = decoded.height;
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("无法创建打印画布上下文。");
      const imageData = ctx.createImageData(decoded.width, decoded.height);
      imageData.data.set(decoded.rgba);
      ctx.putImageData(imageData, 0, 0);
      canvases.push(canvas);
      section.append(canvas);
      context.host.append(section);
    }

    await document.fonts.ready;
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
    );
    if (!context.isDisposed()) await context.ready();
  }

  return {
    render,
    dispose() {
      for (const canvas of canvases) {
        canvas.width = 0;
        canvas.height = 0;
      }
      canvases.length = 0;
    },
  };
}
