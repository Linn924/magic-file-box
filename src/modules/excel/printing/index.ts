import * as XLSX from "xlsx";
import type ExcelJS from "exceljs";
import { paperSize } from "@shared/printing";
import type { PrintRenderer, PrintRenderContext } from "@/types/printing";
import { loadWorkbook } from "../core/workbook/loadWorkbook";
import { cellText, visibleSheetNames } from "../core/workbook/display";
import { workbookAppearance, type PreviewSheet } from "../core/workbook/previewModel";

const MAX_PRINT_ROWS = 5000;
const MAX_PRINT_COLS = 100;

function pickSheetName(book: XLSX.WorkBook, preferred?: string): string {
  if (preferred && book.Sheets[preferred]) return preferred;
  const visible = visibleSheetNames(book);
  return visible[0] ?? book.SheetNames[0] ?? "";
}

function excelFontColor(value?: Partial<ExcelJS.Color> & { rgb?: string }): string | undefined {
  if (!value) return undefined;
  const hex = "argb" in value ? value.argb : value.rgb;
  if (hex && hex.length >= 6) return "#" + hex.slice(-6);
  return undefined;
}

export function createExcelPrintRenderer(context: PrintRenderContext): PrintRenderer {
  async function printExcel(job: Awaited<ReturnType<typeof window.localPreview.consumePrint>>) {
    const paper = paperSize(job.options);
    const loaded = await loadWorkbook(job.file.bytes, job.file.ext);
    if (context.isDisposed()) return;

    const sheetName = pickSheetName(loaded.book, job.file.view?.excel?.sheet);
    const ws = sheetName ? loaded.book.Sheets[sheetName] : undefined;
    if (!ws) throw Error("找不到可打印的工作表。");

    let styledSheet: PreviewSheet | undefined;
    if (loaded.styled) {
      try {
        styledSheet = workbookAppearance(loaded.styled)?.sheets[sheetName];
      } catch {
        styledSheet = undefined;
      }
    }

    const style = document.createElement("style");
    style.textContent = `
@page{size:${paper.width}mm ${paper.height}mm;margin:10mm}
html,body,#app{margin:0;padding:0;background:white;color:#111827;color-scheme:light;font-family:Calibri,"Microsoft YaHei",sans-serif}
.excel-print-sheet{background:white;color:#111827;width:100%}
.excel-print-title{margin:0 0 6pt;font-size:9pt;color:#475569;font-weight:600}
.excel-print-table{border-collapse:collapse;table-layout:fixed;font-size:9.5pt;color:#111827}
.excel-print-table td,.excel-print-table th{border:1px solid #cbd5e1;padding:2pt 4pt;vertical-align:middle;white-space:pre-wrap;overflow-wrap:anywhere}
.excel-print-table tr{break-inside:avoid}
.excel-print-note{margin:6pt 0 0;font-size:8pt;color:#64748b}
`;
    context.host.append(style);

    const section = document.createElement("section");
    section.className = "print-sheet excel-print-sheet";
    context.host.append(section);

    const title = document.createElement("div");
    title.className = "excel-print-title";
    title.textContent = `${job.file.name} · ${sheetName}`;
    section.append(title);

    const ref = ws["!ref"];
    if (!ref) {
      const empty = document.createElement("p");
      empty.className = "excel-print-note";
      empty.textContent = "此工作表没有数据";
      section.append(empty);
    } else {
      const decoded = XLSX.utils.decode_range(ref);
      const totalRows = decoded.e.r - decoded.s.r + 1;
      const totalCols = decoded.e.c - decoded.s.c + 1;
      const maxC = Math.min(decoded.e.c, decoded.s.c + MAX_PRINT_COLS - 1);

      const activeFilter = job.file.view?.excel?.filters?.find((f) => f.sheet === sheetName);
      const excluded = new Set<number>(
        activeFilter?.columns.flatMap((col) => col.excluded) ?? [],
      );

      const widths = job.file.view?.excel?.widths ?? {};
      const visibleCols: number[] = [];
      for (let c = decoded.s.c; c <= maxC; c++) {
        const colStyle = styledSheet?.columns[c + 1];
        const fallbackCol = ws["!cols"]?.[c];
        if (colStyle?.hidden || fallbackCol?.hidden) continue;
        visibleCols.push(c);
      }

      const merges = ws["!merges"] ?? [];
      const mergeMap = new Map<string, { rowspan: number; colspan: number }>();
      const covered = new Set<string>();
      for (const m of merges) {
        if (m.s.r < decoded.s.r || m.s.c < decoded.s.c || m.s.c > maxC) continue;
        const endC = Math.min(m.e.c, maxC);
        const rowspan = m.e.r - m.s.r + 1;
        const colspan = endC - m.s.c + 1;
        mergeMap.set(`${m.s.r}:${m.s.c}`, { rowspan, colspan });
        for (let r = m.s.r; r <= m.e.r; r++) {
          for (let c = m.s.c; c <= endC; c++) {
            if (r !== m.s.r || c !== m.s.c) covered.add(`${r}:${c}`);
          }
        }
      }

      const table = document.createElement("table");
      table.className = "excel-print-table";
      const colgroup = document.createElement("colgroup");
      for (const c of visibleCols) {
        const colEl = document.createElement("col");
        const customW = widths[`${sheetName}:${c}`];
        const sCol = styledSheet?.columns[c + 1];
        const fCol = ws["!cols"]?.[c];
        const px =
          customW ||
          (sCol?.width !== undefined ? sCol.width * 7 + 5 : undefined) ||
          fCol?.wpx ||
          (sCol?.width || fCol?.wch || 11) * 7 + 5;
        colEl.style.width = `${Math.max(36, Math.round(px))}px`;
        colgroup.append(colEl);
      }
      table.append(colgroup);

      const tbody = document.createElement("tbody");
      let printedRows = 0;
      let truncatedRows = false;
      for (let r = decoded.s.r; r <= decoded.e.r; r++) {
        const rowStyle = styledSheet?.rows[r + 1];
        const fallbackRow = ws["!rows"]?.[r];
        if (excluded.has(r) || rowStyle?.hidden || fallbackRow?.hidden) continue;
        if (printedRows >= MAX_PRINT_ROWS) {
          truncatedRows = true;
          break;
        }
        printedRows++;
        const tr = document.createElement("tr");
        for (const c of visibleCols) {
          const key = `${r}:${c}`;
          if (covered.has(key)) continue;
          const td = document.createElement("td");
          const span = mergeMap.get(key);
          if (span) {
            if (span.rowspan > 1) td.rowSpan = span.rowspan;
            if (span.colspan > 1) td.colSpan = span.colspan;
          }
          const addr = XLSX.utils.encode_cell({ r, c });
          const cell = ws[addr];
          const sCell = styledSheet?.cells[addr];
          if (sCell?.richText?.length) {
            for (const run of sCell.richText) {
              const spanEl = document.createElement("span");
              spanEl.textContent = run.text;
              if (run.font?.bold) spanEl.style.fontWeight = "700";
              if (run.font?.italic) spanEl.style.fontStyle = "italic";
              const col = excelFontColor(run.font?.color as Partial<ExcelJS.Color> & { rgb?: string });
              if (col) spanEl.style.color = col;
              td.append(spanEl);
            }
          } else {
            td.textContent = cellText(cell);
          }
          const horiz = sCell?.style?.alignment?.horizontal as string | undefined;
          const align =
            horiz && horiz !== "general"
              ? horiz
              : cell?.t === "n"
                ? "right"
                : "left";
          td.style.textAlign = align === "centerContinuous" ? "center" : align;
          if (sCell?.style?.font?.bold) td.style.fontWeight = "700";
          if (sCell?.style?.font?.italic) td.style.fontStyle = "italic";
          tr.append(td);
        }
        tbody.append(tr);
      }
      table.append(tbody);
      section.append(table);

      const printablePxW = ((paper.width - 20) * 96) / 25.4;
      const rect = table.getBoundingClientRect();
      if (rect.width > printablePxW + 1) {
        table.style.zoom = String(printablePxW / rect.width);
      }

      if (truncatedRows || totalCols > MAX_PRINT_COLS) {
        const note = document.createElement("p");
        note.className = "excel-print-note";
        note.textContent = `已截断超限范围：最多打印前 ${MAX_PRINT_ROWS} 行 × ${MAX_PRINT_COLS} 列（原表共 ${totalRows} 行 × ${totalCols} 列）。`;
        section.append(note);
      }
    }

    if (context.isDisposed()) return;
    await document.fonts.ready;
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
    );
    if (!context.isDisposed()) await context.ready();
  }

  return { render: printExcel, dispose() {} };
}
