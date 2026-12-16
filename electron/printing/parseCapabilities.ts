import { SaxesParser } from "saxes";
import {
  DEFAULT_AUTO_TRAY,
  STANDARD_PAPER_DMPAPER,
  type PrintPaperSize,
  type PrinterCapabilities,
  type PrinterPaper,
  type PrinterTray,
} from "@shared/printing";

export interface RawWindowsPaperSource {
  rawKind: number;
  sourceName: string;
  kind?: string;
}

export interface RawWindowsPaperSize {
  rawKind: number;
  paperName: string;
  widthHundredthsInch: number;
  heightHundredthsInch: number;
  kind?: string;
}

export interface RawWindowsPrinterCapabilities {
  isValid: boolean;
  supportsColor: boolean | null;
  canDuplex: boolean | null;
  defaultPaperKind?: number;
  paperSources: RawWindowsPaperSource[];
  paperSizes: RawWindowsPaperSize[];
  capabilitiesXml?: string;
  error?: string;
}

interface XmlBinOption {
  schemaName: string;
  displayName?: string;
  loadedPaper?: PrintPaperSize | string;
}

const STANDARD_DMPAPER_TO_NAME: Record<number, PrintPaperSize> = {
  1: "Letter",
  5: "Legal",
  8: "A3",
  9: "A4",
  11: "A5",
  70: "A6",
};

const STANDARD_DIMENSIONS_MM: Array<{ name: PrintPaperSize; w: number; h: number }> = [
  { name: "A3", w: 297, h: 420 },
  { name: "A4", w: 210, h: 297 },
  { name: "A5", w: 148, h: 210 },
  { name: "A6", w: 105, h: 148 },
  { name: "Letter", w: 215.9, h: 279.4 },
  { name: "Legal", w: 215.9, h: 355.6 },
];

const STANDARD_NAME_PATTERNS: Array<{ name: PrintPaperSize; re: RegExp }> = [
  { name: "A3", re: /\bA3\b/i },
  { name: "A4", re: /\bA4\b/i },
  { name: "A5", re: /\bA5\b/i },
  { name: "A6", re: /\bA6\b/i },
  { name: "Letter", re: /\bLetter\b/i },
  { name: "Legal", re: /\bLegal\b/i },
];

export function normalizePrintSchemaPaper(
  value: string,
): PrintPaperSize | string | undefined {
  const raw = value.trim();
  if (!raw) return undefined;
  const colon = raw.indexOf(":");
  const token = colon >= 0 ? raw.slice(colon + 1).trim() : raw;
  if (!token) return undefined;
  const upper = token.toUpperCase();
  if (upper === "ISOA3" || upper === "A3") return "A3";
  if (upper === "ISOA4" || upper === "A4") return "A4";
  if (upper === "ISOA5" || upper === "A5") return "A5";
  if (upper === "ISOA6" || upper === "A6") return "A6";
  if (upper === "NORTHAMERICALETTER" || upper === "LETTER") return "Letter";
  if (upper === "NORTHAMERICALEGAL" || upper === "LEGAL") return "Legal";
  if (upper === "JISB5" || upper === "ISOB5" || upper === "B5") return "B5";
  if (upper === "JISB4" || upper === "ISOB4" || upper === "B4") return "B4";
  return token;
}

function matchPaperName(name: string): PrintPaperSize | undefined {
  for (const item of STANDARD_NAME_PATTERNS) {
    if (item.re.test(name)) return item.name;
  }
  return undefined;
}

export function matchStandardPaper(
  raw: RawWindowsPaperSize,
): PrintPaperSize | undefined {
  const byKind = STANDARD_DMPAPER_TO_NAME[raw.rawKind];
  if (byKind) return byKind;
  const wMm = raw.widthHundredthsInch * 0.254;
  const hMm = raw.heightHundredthsInch * 0.254;
  const nameMatch = matchPaperName(raw.paperName || "");
  if (wMm > 0 && hMm > 0) {
    const min = Math.min(wMm, hMm);
    const max = Math.max(wMm, hMm);
    for (const std of STANDARD_DIMENSIONS_MM) {
      if (Math.abs(min - std.w) <= 3 && Math.abs(max - std.h) <= 3) {
        if (nameMatch && nameMatch !== std.name) return undefined;
        return std.name;
      }
    }
    return undefined;
  }
  return nameMatch;
}

interface ParsedCapabilitiesXml {
  binsByFeature: Record<"job" | "document" | "page", XmlBinOption[]>;
  papers: PrinterPaper[];
  color: boolean | null;
  duplex: boolean | null;
}

function localName(qname: string): string {
  const idx = qname.indexOf(":");
  return idx >= 0 ? qname.slice(idx + 1) : qname;
}

function parseCapabilitiesXml(xml?: string): ParsedCapabilitiesXml {
  const empty: ParsedCapabilitiesXml = {
    binsByFeature: { job: [], document: [], page: [] },
    papers: [],
    color: null,
    duplex: null,
  };
  if (!xml || !xml.trim()) return empty;
  try {
    const parser = new SaxesParser({ xmlns: false });
    const stack: Array<{ tag: string; name: string }> = [];
    let currentBinFeature: "job" | "document" | "page" | null = null;
    let currentBin: XmlBinOption | null = null;
    let currentPaperFeature = false;
    let currentPaper: { schemaName: string; displayName?: string; wMicrons?: number; hMicrons?: number } | null = null;
    let inColorFeature = false;
    let inDuplexFeature = false;
    let captureTarget: "binDisplay" | "binLoaded" | "paperDisplay" | "paperW" | "paperH" | null = null;
    let captureText = "";
    const colorOptions = new Set<string>();
    const duplexOptions = new Set<string>();

    parser.on("opentag", (node) => {
      const tag = localName(node.name);
      const attrName = typeof node.attributes.name === "string" ? node.attributes.name : "";
      stack.push({ tag, name: attrName });

      if (tag === "Feature") {
        if (attrName.endsWith(":JobInputBin")) currentBinFeature = "job";
        else if (attrName.endsWith(":DocumentInputBin")) currentBinFeature = "document";
        else if (attrName.endsWith(":PageInputBin")) currentBinFeature = "page";
        else if (attrName.endsWith(":PageMediaSize")) currentPaperFeature = true;
        else if (attrName.endsWith(":PageOutputColor")) inColorFeature = true;
        else if (attrName.endsWith(":JobDuplexAllDocumentsContiguously")) inDuplexFeature = true;
        return;
      }

      if (tag === "Option") {
        if (currentBinFeature) {
          currentBin = { schemaName: attrName };
        } else if (currentPaperFeature) {
          currentPaper = { schemaName: attrName };
        } else if (inColorFeature && attrName) {
          colorOptions.add(localName(attrName).toLowerCase());
        } else if (inDuplexFeature && attrName) {
          duplexOptions.add(localName(attrName).toLowerCase());
        }
        return;
      }

      if (tag === "Value" && stack.length >= 2) {
        const parent = stack[stack.length - 2]!;
        if (currentBin) {
          if (parent.tag === "Property" && parent.name.endsWith(":DisplayName")) {
            captureTarget = "binDisplay";
            captureText = "";
          } else if (
            (parent.tag === "ScoredProperty" || parent.tag === "Property") &&
            parent.name.endsWith(":MediaSizeLoaded")
          ) {
            captureTarget = "binLoaded";
            captureText = "";
          }
        } else if (currentPaper) {
          if (parent.tag === "Property" && parent.name.endsWith(":DisplayName")) {
            captureTarget = "paperDisplay";
            captureText = "";
          } else if (parent.tag === "ScoredProperty" && parent.name.endsWith(":MediaSizeWidth")) {
            captureTarget = "paperW";
            captureText = "";
          } else if (parent.tag === "ScoredProperty" && parent.name.endsWith(":MediaSizeHeight")) {
            captureTarget = "paperH";
            captureText = "";
          }
        }
      }
    });

    parser.on("text", (text) => {
      if (captureTarget) captureText += text;
    });

    parser.on("closetag", (node) => {
      const tag = localName(node.name);
      const popped = stack.pop();
      if (tag === "Value" && captureTarget) {
        const value = captureText.trim();
        if (captureTarget === "binDisplay" && currentBin && value) {
          currentBin.displayName = value;
        } else if (captureTarget === "binLoaded" && currentBin && value) {
          currentBin.loadedPaper = normalizePrintSchemaPaper(value);
        } else if (captureTarget === "paperDisplay" && currentPaper && value) {
          currentPaper.displayName = value;
        } else if (captureTarget === "paperW" && currentPaper) {
          const num = Number(value);
          if (Number.isFinite(num) && num > 0) currentPaper.wMicrons = num;
        } else if (captureTarget === "paperH" && currentPaper) {
          const num = Number(value);
          if (Number.isFinite(num) && num > 0) currentPaper.hMicrons = num;
        }
        captureTarget = null;
        captureText = "";
        return;
      }

      if (tag === "Option") {
        if (currentBin && currentBinFeature) {
          empty.binsByFeature[currentBinFeature].push(currentBin);
          currentBin = null;
        } else if (currentPaper && currentPaperFeature) {
          const stdRaw = normalizePrintSchemaPaper(currentPaper.schemaName);
          const standard =
            stdRaw && stdRaw in STANDARD_PAPER_DMPAPER
              ? (stdRaw as PrintPaperSize)
              : matchPaperName(currentPaper.displayName || "");
          empty.papers.push({
            id: standard ? STANDARD_PAPER_DMPAPER[standard] : -1,
            name: currentPaper.displayName || currentPaper.schemaName,
            standard,
            widthMm: currentPaper.wMicrons ? Math.round((currentPaper.wMicrons / 1000) * 10) / 10 : undefined,
            heightMm: currentPaper.hMicrons ? Math.round((currentPaper.hMicrons / 1000) * 10) / 10 : undefined,
          });
          currentPaper = null;
        }
        return;
      }

      if (tag === "Feature" && popped) {
        if (popped.name.endsWith(":JobInputBin") && currentBinFeature === "job") currentBinFeature = null;
        else if (popped.name.endsWith(":DocumentInputBin") && currentBinFeature === "document") currentBinFeature = null;
        else if (popped.name.endsWith(":PageInputBin") && currentBinFeature === "page") currentBinFeature = null;
        else if (popped.name.endsWith(":PageMediaSize")) currentPaperFeature = false;
        else if (popped.name.endsWith(":PageOutputColor")) inColorFeature = false;
        else if (popped.name.endsWith(":JobDuplexAllDocumentsContiguously")) inDuplexFeature = false;
      }
    });

    parser.write(xml).close();

    if (colorOptions.size > 0) {
      empty.color = colorOptions.has("color");
    }
    if (duplexOptions.size > 0) {
      empty.duplex =
        duplexOptions.has("twosidedlongedge") || duplexOptions.has("twosidedshortedge");
    }
    return empty;
  } catch {
    return empty;
  }
}

function isAutoSource(source: RawWindowsPaperSource): boolean {
  if (source.rawKind === 15 || source.rawKind === 7) return true;
  if (source.kind === "AutomaticFeed" || source.kind === "FormSource") return true;
  return /^(auto|automatically select|自动)/i.test((source.sourceName || "").trim());
}

function isAutoXmlBin(bin: XmlBinOption): boolean {
  const schema = localName(bin.schemaName || "").toLowerCase();
  const display = (bin.displayName || "").trim();
  return (
    schema === "autoselect" ||
    schema === "auto" ||
    /^(auto|automatically select|自动)/i.test(display)
  );
}

function isManualText(text: string): boolean {
  return /manual|手动|旁路|bypass/i.test(text);
}

function extractTrayNumber(text: string): string | undefined {
  const match = text.match(/(?:纸盒|tray|cassette)\s*(\d+)/i);
  return match?.[1];
}

function matchXmlBin(
  source: RawWindowsPaperSource,
  candidates: XmlBinOption[],
  used: Set<number>,
): XmlBinOption | undefined {
  const sourceName = (source.sourceName || "").trim().toLowerCase();
  // 1. Exact displayName match
  for (let i = 0; i < candidates.length; i++) {
    if (used.has(i)) continue;
    const bin = candidates[i]!;
    if ((bin.displayName || "").trim().toLowerCase() === sourceName && sourceName) {
      used.add(i);
      return bin;
    }
  }
  // 2. Manual / bypass match
  const sourceIsManual = source.rawKind === 4 || isManualText(source.sourceName || "");
  if (sourceIsManual) {
    for (let i = 0; i < candidates.length; i++) {
      if (used.has(i)) continue;
      const bin = candidates[i]!;
      if (isManualText(bin.displayName || "") || isManualText(bin.schemaName || "")) {
        used.add(i);
        return bin;
      }
    }
  }
  // 3. Tray number match
  const sourceNo = extractTrayNumber(source.sourceName || "");
  if (sourceNo) {
    for (let i = 0; i < candidates.length; i++) {
      if (used.has(i)) continue;
      const bin = candidates[i]!;
      const binNo =
        extractTrayNumber(bin.schemaName || "") ||
        extractTrayNumber(bin.displayName || "");
      if (binNo && binNo === sourceNo) {
        used.add(i);
        return bin;
      }
    }
  }
  return undefined;
}

export function parseWindowsCapabilities(
  deviceName: string,
  raw: RawWindowsPrinterCapabilities,
  inspectedAt = Date.now(),
): PrinterCapabilities {
  const xml = parseCapabilitiesXml(raw.capabilitiesXml);
  const xmlBins =
    xml.binsByFeature.job.length > 0
      ? xml.binsByFeature.job
      : xml.binsByFeature.document.length > 0
        ? xml.binsByFeature.document
        : xml.binsByFeature.page;

  const autoSource = raw.paperSources.find(isAutoSource);
  const trays: PrinterTray[] = [
    {
      ...DEFAULT_AUTO_TRAY,
      id: autoSource?.rawKind ?? DEFAULT_AUTO_TRAY.id,
      schemaName: xmlBins.find(isAutoXmlBin)?.schemaName,
    },
  ];

  const nonAutoXml = xmlBins.filter((b) => !isAutoXmlBin(b));
  const usedXml = new Set<number>();
  const seenKeys = new Set<string>(["auto"]);

  for (const source of raw.paperSources) {
    if (isAutoSource(source)) continue;
    const key = `bin:${source.rawKind}`;
    if (seenKeys.has(key)) continue;
    seenKeys.add(key);
    const matched = matchXmlBin(source, nonAutoXml, usedXml);
    trays.push({
      id: source.rawKind,
      key,
      name: (matched?.displayName || source.sourceName || `纸盒 ${source.rawKind}`).trim(),
      schemaName: matched?.schemaName,
      loadedPaper: matched?.loadedPaper,
    });
  }

  for (let i = 0; i < nonAutoXml.length; i++) {
    if (usedXml.has(i)) continue;
    const bin = nonAutoXml[i]!;
    const cleaned = bin.schemaName.replace(/[^\w:.-]/g, "");
    if (!cleaned) continue;
    const key = `schema:${cleaned}`;
    if (seenKeys.has(key)) continue;
    seenKeys.add(key);
    trays.push({
      id: -1,
      key,
      name: (bin.displayName || localName(bin.schemaName)).trim(),
      schemaName: bin.schemaName,
      loadedPaper: bin.loadedPaper,
    });
  }

  const papers: PrinterPaper[] = [];
  const seenPapers = new Set<string>();
  const rawPapers = raw.paperSizes.length > 0 ? raw.paperSizes : [];
  if (rawPapers.length > 0) {
    for (const p of rawPapers) {
      const standard = matchStandardPaper(p);
      const dedupeKey = standard ? `std:${standard}` : `id:${p.rawKind}:${p.paperName}`;
      if (seenPapers.has(dedupeKey)) continue;
      seenPapers.add(dedupeKey);
      papers.push({
        id: p.rawKind,
        name: p.paperName || standard || String(p.rawKind),
        standard,
        widthMm: p.widthHundredthsInch > 0 ? Math.round(p.widthHundredthsInch * 0.254 * 10) / 10 : undefined,
        heightMm: p.heightHundredthsInch > 0 ? Math.round(p.heightHundredthsInch * 0.254 * 10) / 10 : undefined,
      });
    }
  } else {
    for (const p of xml.papers) {
      const dedupeKey = p.standard ? `std:${p.standard}` : `name:${p.name}`;
      if (seenPapers.has(dedupeKey)) continue;
      seenPapers.add(dedupeKey);
      papers.push(p);
    }
  }

  const defaultPaper =
    typeof raw.defaultPaperKind === "number"
      ? STANDARD_DMPAPER_TO_NAME[raw.defaultPaperKind]
      : undefined;

  return {
    deviceName,
    source: raw.isValid ? "windows" : "fallback",
    trays,
    papers,
    color: raw.supportsColor !== null ? raw.supportsColor : xml.color,
    duplex: raw.canDuplex !== null ? raw.canDuplex : xml.duplex,
    defaultPaper,
    inspectedAt,
    warning: !raw.isValid
      ? raw.error || "打印机驱动未返回有效能力信息，已使用默认选项。"
      : undefined,
  };
}
