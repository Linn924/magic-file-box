import { paperSize } from "@shared/printing";
import type { PrintRenderer, PrintRenderContext } from "@/types/printing";
import { renderMarkdown, safeSvg } from "../core/markdown";
import { renderDiagram } from "../core/mermaid";

const MAX_TEXT_PRINT_CHARS = 2_000_000;

function decodeText(bytes: Uint8Array, preferred?: string): string {
  let encoding =
    preferred && ["utf-8", "gb18030", "utf-16le", "utf-16be"].includes(preferred)
      ? preferred
      : bytes[0] === 255 && bytes[1] === 254
        ? "utf-16le"
        : bytes[0] === 254 && bytes[1] === 255
          ? "utf-16be"
          : "utf-8";
  if (encoding === "utf-8" && !preferred) {
    try {
      return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } catch {
      encoding = "gb18030";
    }
  }
  return new TextDecoder(encoding).decode(bytes);
}

function markdownPrintCss(paper: { width: number; height: number }): string {
  return `
@page{size:${paper.width}mm ${paper.height}mm;margin:12mm}
html,body,#app{margin:0;padding:0;background:white;color:#111827;color-scheme:light;font-family:"Microsoft YaHei","Segoe UI",sans-serif}
.text-print-sheet{background:white;color:#111827;width:100%}
.print-markdown{font-size:10.5pt;line-height:1.7;color:#111827;word-break:break-word}
.print-markdown h1,.print-markdown h2,.print-markdown h3,.print-markdown h4{color:#0f172a;margin:14pt 0 6pt;page-break-after:avoid;break-after:avoid}
.print-markdown h1{font-size:18pt;border-bottom:1px solid #d0d7de;padding-bottom:4pt;margin-top:0}
.print-markdown h2{font-size:14pt}
.print-markdown h3{font-size:12pt}
.print-markdown p{margin:6pt 0}
.print-markdown ul,.print-markdown ol{margin:6pt 0;padding-left:18pt}
.print-markdown blockquote{margin:8pt 0;padding:4pt 10pt;border-left:3px solid #2563eb;background:#f8fafc;color:#334155}
.print-markdown pre{background:#f6f8fa;border:1px solid #d0d7de;border-radius:4pt;padding:8pt 10pt;font-family:Consolas,"Microsoft YaHei",monospace;font-size:8.5pt;line-height:1.5;white-space:pre-wrap;overflow-wrap:anywhere;break-inside:avoid}
.print-markdown :not(pre)>code{background:#f1f5f9;padding:1pt 3pt;border-radius:2pt;font-family:Consolas,monospace;font-size:9pt}
.print-markdown .md-table-scroll{margin:8pt 0;overflow:visible}
.print-markdown table{width:100%;max-width:100%;border-collapse:collapse;table-layout:fixed;font-size:9pt}
.print-markdown th,.print-markdown td{border:1px solid #cbd5e1;padding:4pt 6pt;vertical-align:top;overflow-wrap:anywhere;text-align:left}
.print-markdown th{background:#f1f5f9;font-weight:600}
.print-markdown tr{break-inside:avoid}
.print-markdown img{max-width:100%;height:auto;break-inside:avoid}
.print-markdown .md-diagram{padding:6pt 0;break-inside:avoid}
.print-markdown .md-diagram svg{display:block;max-width:100%;height:auto;margin:0 auto}
.print-markdown .md-diagram-source{display:none}
.print-markdown .md-image-error,.print-markdown .md-diagram-error{display:block;color:#64748b;font-size:8.5pt;padding:4pt 6pt;border:1px dashed #cbd5e1}
.print-markdown a{color:#1d4ed8;text-decoration:underline}
.print-markdown .katex-display{overflow:visible;margin:8pt 0}
.print-text-body{margin:0;padding:0;font-family:Consolas,"Microsoft YaHei",monospace;font-size:9.5pt;line-height:1.55;color:#111827;white-space:pre-wrap;overflow-wrap:anywhere}
`;
}

export function createTextPrintRenderer(context: PrintRenderContext): PrintRenderer {
  const objectUrls: string[] = [];

  async function printText(job: Awaited<ReturnType<typeof window.localPreview.consumePrint>>) {
    const paper = paperSize(job.options);
    const raw = decodeText(job.file.bytes, job.file.view?.encoding);
    if (raw.length > MAX_TEXT_PRINT_CHARS) {
      throw Error("文本内容过长，建议拆分后再打印。");
    }

    const style = document.createElement("style");
    style.textContent = markdownPrintCss(paper);
    context.host.append(style);

    const isMdRendered =
      (job.file.ext === "md" || job.file.view?.text?.language === "markdown") &&
      !job.file.view?.markdown?.source;

    const section = document.createElement("section");
    section.className = isMdRendered
      ? "print-sheet text-print-sheet md-print-sheet"
      : "print-sheet text-print-sheet";
    context.host.append(section);

    if (isMdRendered) {
      const article = document.createElement("article");
      article.className = "markdown print-markdown";
      article.innerHTML = renderMarkdown(raw);
      section.append(article);

      let imgTotal = 0;
      let imgCount = 0;
      for (const img of article.querySelectorAll<HTMLImageElement>("img[data-md-image]")) {
        if (context.isDisposed()) return;
        if (++imgCount > 64 || imgTotal >= 64 * 1024 * 1024) {
          img.hidden = true;
          continue;
        }
        try {
          const res = await window.localPreview.markdownImage(
            job.file.id,
            img.dataset.mdImage || "",
          );
          if (context.isDisposed()) return;
          imgTotal += res.data.byteLength;
          if (imgTotal > 64 * 1024 * 1024) {
            img.hidden = true;
            continue;
          }
          const payload =
            res.mime === "image/svg+xml"
              ? safeSvg(new TextDecoder().decode(res.data))
              : res.data;
          const url = URL.createObjectURL(
            new Blob([payload as BlobPart], { type: res.mime }),
          );
          objectUrls.push(url);
          img.src = url;
          await img.decode().catch(() => {});
        } catch {
          img.hidden = true;
        }
      }

      let diagramCount = 0;
      for (const code of article.querySelectorAll<HTMLElement>("pre > code.language-mermaid")) {
        if (context.isDisposed()) return;
        if (++diagramCount > 20) break;
        const pre = code.parentElement;
        if (!pre) continue;
        try {
          const svg = await renderDiagram(
            code.textContent || "",
            false,
            () => !context.isDisposed(),
          );
          if (context.isDisposed()) return;
          const host = document.createElement("div");
          host.className = "md-diagram";
          host.innerHTML = svg;
          pre.classList.add("md-diagram-source");
          pre.after(host);
        } catch {
          // Keep source <pre> visible if diagram fails.
        }
      }
    } else {
      let text = raw;
      const isJson = job.file.ext === "json" || job.file.view?.text?.language === "json";
      if (isJson) {
        try {
          text = JSON.stringify(JSON.parse(raw), null, 2);
        } catch {
          text = raw;
        }
      }
      const pre = document.createElement("pre");
      pre.className = "print-text-body";
      pre.textContent = text;
      section.append(pre);
    }

    if (context.isDisposed()) return;
    await document.fonts.ready;
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
    );
    if (!context.isDisposed()) await context.ready();
  }

  return {
    render: printText,
    dispose() {
      for (const url of objectUrls) URL.revokeObjectURL(url);
      objectUrls.length = 0;
    },
  };
}
