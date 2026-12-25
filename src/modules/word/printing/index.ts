import {paperSize} from '@shared/printing';
import {sheetStyle} from '@/utils/printStyles';
import type {PrintRenderer, PrintRenderContext} from '@/types/printing';

export function createWordPrintRenderer(context: PrintRenderContext): PrintRenderer {
  async function printWord(job: Awaited<ReturnType<typeof window.localPreview.consumePrint>>) {
    const paper = paperSize(job.options);
    const style = document.createElement("style");
    style.textContent =
      sheetStyle(paper) +
      `.print-sheet.word-host{display:block;width:${paper.width}mm;height:auto;min-height:0;padding:0;overflow:visible;break-after:auto}` +
      `.print-sheet.word-host section.docx{margin:0 auto !important;box-shadow:none !important;background:white !important;break-after:page}` +
      `.print-sheet.word-host section.docx:last-child{break-after:auto}`;
    context.host.append(style);
    const section = document.createElement("section");
    section.className = "print-sheet word-host";
    const body = document.createElement("div");
    section.append(body);
    context.host.append(section);
    const { renderAsync } = await import("docx-preview");
    await renderAsync(job.file.bytes, body, body, {
      useBase64URL: true,
      renderAltChunks: false,
      inWrapper: false,
      hideWrapperOnPrint: true,
      breakPages: true,
      renderHeaders: true,
      renderFooters: true,
    });
    if (context.isDisposed()) return;
    await document.fonts.ready;
    if (context.isDisposed()) return;
    const paperPxW = (paper.width * 96) / 25.4;
    const paperPxH = (paper.height * 96) / 25.4;
    for (const pageEl of body.querySelectorAll<HTMLElement>("section.docx")) {
      const rect = pageEl.getBoundingClientRect();
      if (rect.width > paperPxW + 1) {
        pageEl.style.zoom = String(paperPxW / rect.width);
      }
      const scaledRect = pageEl.getBoundingClientRect();
      if (scaledRect.height > paperPxH - 1 && scaledRect.height <= paperPxH + 4) {
        pageEl.style.minHeight = `${Math.max(10, paper.height - 0.5)}mm`;
      }
    }
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
    );
    if (!context.isDisposed()) await context.ready();
  }

  return {render: printWord, dispose() {}};
}
