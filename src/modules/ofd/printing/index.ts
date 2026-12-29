import { paperSize } from "@shared/printing";
import type { PrintRenderContext, PrintRenderer } from "@/types/printing";
import { parseOfdDocument } from "../core/parser";
import { renderOfdPageSvg } from "../core/svg";
import { mountOfdFonts, sanitizeOfdSvg, type MountedOfdFonts } from "../core/fonts";

export function createOfdPrintRenderer(context: PrintRenderContext): PrintRenderer {
  let fonts: MountedOfdFonts | undefined;

  async function render(job: Awaited<ReturnType<typeof window.localPreview.consumePrint>>) {
    const paper = paperSize(job.options);
    const doc = await parseOfdDocument(job.file.bytes);
    if (context.isDisposed()) return;
    if (!doc.pages.length) {
      throw new Error("OFD 文档中没有可打印页面。");
    }

    const style = document.createElement("style");
    style.textContent =
      `@page{size:${paper.width}mm ${paper.height}mm;margin:0}` +
      `html,body,#app{margin:0;padding:0;background:white;color:black;color-scheme:light}` +
      `.print-sheet{box-sizing:border-box;width:${paper.width}mm;height:${paper.height}mm;padding:0;break-after:page;display:flex;align-items:center;justify-content:center;overflow:hidden}` +
      `.print-sheet:last-child{break-after:auto}` +
      `.print-sheet svg{display:block;max-width:100%;max-height:100%;width:100%;height:100%}`;
    context.host.append(style);

    fonts = mountOfdFonts(doc, document.head);
    for (let i = 0; i < doc.pages.length; i++) {
      if (context.isDisposed()) return;
      const section = document.createElement("section");
      section.className = "print-sheet";
      const svg = sanitizeOfdSvg(renderOfdPageSvg(doc, i, fonts.aliases));
      if (svg) section.append(svg);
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
      fonts?.dispose();
      fonts = undefined;
    },
  };
}
