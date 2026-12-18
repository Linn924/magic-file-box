export interface PreviewFile {
  id: string;
  name: string;
  size: number;
  ext: string;
  bytes: Uint8Array;
  error: string;
  source?: import('./fileSource').FileSource;
  view?: {
    zoom: number;
    scroll: Array<{ top: number; left: number }>;
    fit?: "original" | "width" | "page";
    encoding?: string;
    /** Session-only position in a file-backed preview. */
    source?: { start: number; column: number; sheet?: string; encoding?: string };
    /** PDF temporary rotation in degrees; does not modify the source file. */
    rotate?: 0 | 90 | 180 | 270;
    /** Session-only unlock state; never included in application settings. */
    pdfPassword?: string;
    pdfPrintAllowed?: boolean;
    /** Session-only physical page and row progress; survives automatic regrouping. */
    pdfReading?: {page:number;fraction:number};
    image?: {rotate:0|90|180|270;originalPixels:boolean};
    text?: {folded:number[];language?:import('./languageMapping').LanguageId};
    markdownAnchor?:string;
    markdown?:{source:boolean;outline:boolean};
    /** Dismissed preview messages, scoped to this in-memory file session. */
    dismissedPreviewNotices?:string[];
    excel?: {
      sheet: string;
      columns: number;
      rows: number;
      widths: Record<string, number>;
      filters?: SheetFilter[];
    };
    /** Word temporary table column widths: `tableIndex:colIndex` → px. */
    word?: { widths: Record<string, number>; outline?: boolean };
  };
}

/** Preview-only row indices. No cell contents or workbook bytes in the filter state. */
export interface SheetFilter {
  sheet: string;
  range: string;
  columns: { column: number; excluded: number[] }[];
}
