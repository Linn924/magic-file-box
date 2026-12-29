import JSZip from "jszip";
import { attr, findChild, findChildren, parseXml, type XmlNode } from "./xml";

export const MAX_OFD_PAGES = 500;
const MAX_OFD_ASSET_BYTES = 16 * 1024 * 1024;

export interface OfdBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface OfdColor {
  css: string;
  opacity: number;
}

export interface OfdFont {
  id: string;
  fontName: string;
  familyName?: string;
  bold?: boolean;
  italic?: boolean;
  fontData?: Uint8Array;
}

export interface OfdMedia {
  id: string;
  mime: string;
  dataUrl?: string;
  unsupported?: boolean;
}

export interface OfdTextCode {
  x: number;
  y: number;
  deltaX: number[];
  deltaY: number[];
  text: string;
}

export interface OfdPathObject {
  kind: "path";
  boundary: OfdBox;
  ctm?: number[];
  lineWidth: number;
  cap: "butt" | "round" | "square";
  join: "miter" | "round" | "bevel";
  miterLimit?: number;
  dashPattern?: number[];
  dashOffset?: number;
  stroke: boolean;
  fill: boolean;
  strokeColor?: OfdColor;
  fillColor?: OfdColor;
  abbreviatedData: string;
  alpha?: number;
}

export interface OfdTextObject {
  kind: "text";
  boundary: OfdBox;
  ctm?: number[];
  fontId?: string;
  size: number;
  weight?: number;
  italic?: boolean;
  hScale?: number;
  fill: boolean;
  stroke: boolean;
  fillColor?: OfdColor;
  strokeColor?: OfdColor;
  lineWidth?: number;
  codes: OfdTextCode[];
  alpha?: number;
}

export interface OfdImageObject {
  kind: "image";
  boundary: OfdBox;
  ctm?: number[];
  resourceId: string;
  alpha?: number;
}

export interface OfdPageBlock {
  kind: "block";
  boundary?: OfdBox;
  ctm?: number[];
  objects: OfdObject[];
}

export type OfdObject = OfdPathObject | OfdTextObject | OfdImageObject | OfdPageBlock;

export interface OfdLayer {
  zOrder: number;
  objects: OfdObject[];
}

export interface OfdStamp {
  boundary: OfdBox;
  imageUrl?: string;
  innerSvg?: string;
}

export interface OfdPage {
  id: string;
  index: number;
  box: OfdBox;
  layers: OfdLayer[];
  stamps: OfdStamp[];
  plainText: string;
}

export interface OfdDocument {
  pages: OfdPage[];
  fonts: Map<string, OfdFont>;
  medias: Map<string, OfdMedia>;
  title?: string;
  hasUnsupportedStamp: boolean;
  hasUnsupportedMedia: boolean;
}

export interface OfdSearchHit {
  pageIndex: number;
  matchStart: number;
  matchEnd: number;
  snippet: string;
}

function parseNumbers(raw: string | undefined): number[] {
  if (!raw) return [];
  const nums: number[] = [];
  for (const part of raw.trim().split(/[\s,]+/)) {
    if (!part) continue;
    const n = Number(part);
    if (Number.isFinite(n)) nums.push(n);
  }
  return nums;
}

export function parseOfdBox(raw: string | undefined, fallback: OfdBox = { x: 0, y: 0, w: 210, h: 297 }): OfdBox {
  const nums = parseNumbers(raw);
  if (nums.length >= 4 && nums[2]! > 0 && nums[3]! > 0) {
    return { x: nums[0]!, y: nums[1]!, w: nums[2]!, h: nums[3]! };
  }
  return fallback;
}

export function expandOfdDelta(raw: string | undefined): number[] {
  if (!raw || !raw.trim()) return [];
  const tokens = raw.trim().split(/\s+/);
  const out: number[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]!;
    if (token === "g" && i + 2 < tokens.length) {
      const count = Math.min(2000, Math.max(0, Math.floor(Number(tokens[i + 1]))));
      const value = Number(tokens[i + 2]);
      if (Number.isFinite(value)) {
        for (let c = 0; c < count; c++) out.push(value);
      }
      i += 2;
      continue;
    }
    const n = Number(token);
    if (Number.isFinite(n)) out.push(n);
  }
  return out;
}

export function ofdPathToSvg(abbreviated: string): string {
  const tokens = abbreviated.trim().split(/\s+/);
  const out: string[] = [];
  let i = 0;
  const take = (count: number) => {
    const slice = tokens.slice(i, i + count);
    i += count;
    return slice.join(" ");
  };
  while (i < tokens.length) {
    const op = tokens[i++]!;
    switch (op) {
      case "S":
      case "M":
        out.push(`M ${take(2)}`);
        break;
      case "L":
        out.push(`L ${take(2)}`);
        break;
      case "Q":
        out.push(`Q ${take(4)}`);
        break;
      case "B":
        out.push(`C ${take(6)}`);
        break;
      case "A":
        // OFD: rx ry rotation largeArc sweep x y
        out.push(`A ${take(7)}`);
        break;
      case "C":
        out.push("Z");
        break;
      default:
        out.push(op);
        break;
    }
  }
  return out.join(" ");
}

export function parseOfdColor(node: XmlNode | undefined, fallback?: string): OfdColor | undefined {
  if (!node) {
    return fallback ? { css: fallback, opacity: 1 } : undefined;
  }
  const valueAttr = attr(node, "Value");
  const alphaAttr = attr(node, "Alpha");
  const opacity = alphaAttr !== undefined
    ? Math.max(0, Math.min(1, Number(alphaAttr) / 255))
    : 1;

  if (!valueAttr) {
    return fallback ? { css: fallback, opacity } : undefined;
  }
  const trimmed = valueAttr.trim();
  if (trimmed.startsWith("#")) {
    return { css: trimmed, opacity };
  }
  const parts = parseNumbers(trimmed);
  if (parts.length === 1) {
    const g = Math.max(0, Math.min(255, Math.round(parts[0]!)));
    return { css: `rgb(${g}, ${g}, ${g})`, opacity };
  }
  if (parts.length === 3) {
    const [r, g, b] = parts.map((v) => Math.max(0, Math.min(255, Math.round(v))));
    return { css: `rgb(${r}, ${g}, ${b})`, opacity };
  }
  if (parts.length === 4) {
    // CMYK (0-255 or 0-1)
    const maxVal = Math.max(...parts) > 1 ? 255 : 1;
    const [c, m, y, k] = parts.map((v) => Math.max(0, Math.min(1, v / maxVal)));
    const r = Math.round(255 * (1 - c!) * (1 - k!));
    const g = Math.round(255 * (1 - m!) * (1 - k!));
    const b = Math.round(255 * (1 - y!) * (1 - k!));
    return { css: `rgb(${r}, ${g}, ${b})`, opacity };
  }
  return fallback ? { css: fallback, opacity } : undefined;
}

function buildZipLookup(zip: JSZip) {
  const lowerMap = new Map<string, string>();
  for (const key of Object.keys(zip.files)) {
    lowerMap.set(key.replace(/^\/+/, "").replace(/\\/g, "/").toLowerCase(), key);
  }
  return {
    resolve(baseDir: string, refPath: string): string | null {
      const clean = refPath.trim().replace(/\\/g, "/");
      if (!clean) return null;
      const joined = clean.startsWith("/")
        ? clean.slice(1)
        : baseDir
          ? `${baseDir.replace(/\/+$/, "")}/${clean}`
          : clean;
      const parts: string[] = [];
      for (const seg of joined.split("/")) {
        if (!seg || seg === ".") continue;
        if (seg === "..") {
          if (parts.length) parts.pop();
        } else {
          parts.push(seg);
        }
      }
      const norm = parts.join("/");
      if (zip.file(norm)) return norm;
      return lowerMap.get(norm.toLowerCase()) ?? lowerMap.get(clean.replace(/^\/+/, "").toLowerCase()) ?? null;
    },
    async readText(zipPath: string): Promise<string | null> {
      const file = zip.file(zipPath);
      if (!file) return null;
      return file.async("string");
    },
    async readBytes(zipPath: string): Promise<Uint8Array | null> {
      const file = zip.file(zipPath);
      if (!file) return null;
      const internal = (file as unknown as { _data?: { uncompressedSize?: number } })._data;
      if (internal?.uncompressedSize && internal.uncompressedSize > MAX_OFD_ASSET_BYTES) {
        return null;
      }
      const bytes = await file.async("uint8array");
      if (bytes.byteLength > MAX_OFD_ASSET_BYTES) return null;
      return bytes;
    },
  };
}

function dirOf(zipPath: string): string {
  const slash = zipPath.lastIndexOf("/");
  return slash >= 0 ? zipPath.slice(0, slash) : "";
}

function detectImageMime(bytes: Uint8Array, mediaType?: string, filePath?: string): string | null {
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    return "image/png";
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }
  if (bytes.length >= 4 && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38) {
    return "image/gif";
  }
  if (bytes.length >= 2 && bytes[0] === 0x42 && bytes[1] === 0x4d) {
    return "image/bmp";
  }
  if (bytes.length >= 12 && bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[8] === 0x57 && bytes[9] === 0x45) {
    return "image/webp";
  }
  const lower = (filePath || "").toLowerCase();
  const fmt = (mediaType || "").toLowerCase();
  if (lower.endsWith(".png") || fmt.includes("png")) return "image/png";
  if (lower.endsWith(".jpg") || lower.endsWith(".jpeg") || fmt.includes("jpg") || fmt.includes("jpeg")) return "image/jpeg";
  if (lower.endsWith(".gif") || fmt.includes("gif")) return "image/gif";
  if (lower.endsWith(".bmp") || fmt.includes("bmp")) return "image/bmp";
  if (lower.endsWith(".webp") || fmt.includes("webp")) return "image/webp";
  return null;
}

function toBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== "undefined") {
    return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString("base64");
  }
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function parseCap(raw: string | undefined): "butt" | "round" | "square" {
  const v = (raw || "").toLowerCase();
  if (v === "round") return "round";
  if (v === "square") return "square";
  return "butt";
}

function parseJoin(raw: string | undefined): "miter" | "round" | "bevel" {
  const v = (raw || "").toLowerCase();
  if (v === "round") return "round";
  if (v === "bevel") return "bevel";
  return "miter";
}

function parseLayerObjects(layerNode: XmlNode, textOut: string[]): OfdObject[] {
  const objects: OfdObject[] = [];
  for (const child of layerNode.children) {
    const name = child.localName;
    if (name === "PathObject") {
      const boundary = parseOfdBox(attr(child, "Boundary"), { x: 0, y: 0, w: 0, h: 0 });
      const ctmNums = parseNumbers(attr(child, "CTM"));
      const fillAttr = attr(child, "Fill");
      const strokeAttr = attr(child, "Stroke");
      const fillColorNode = findChild(child, "FillColor");
      const strokeColorNode = findChild(child, "StrokeColor");
      const fill = fillAttr !== undefined ? fillAttr === "true" : Boolean(fillColorNode);
      const stroke = strokeAttr !== undefined ? strokeAttr !== "false" : true;
      const lineWidthRaw = Number(attr(child, "LineWidth"));
      const lineWidth = Number.isFinite(lineWidthRaw) && lineWidthRaw >= 0 ? lineWidthRaw : 0.353;
      const dashPattern = parseNumbers(attr(child, "DashPattern"));
      const dashOffsetRaw = Number(attr(child, "DashOffset"));
      const miterLimitRaw = Number(attr(child, "MiterLimit"));
      const alphaRaw = Number(attr(child, "Alpha"));
      const abbreviatedData = findChild(child, "AbbreviatedData")?.text.trim() || "";
      if (!abbreviatedData) continue;

      objects.push({
        kind: "path",
        boundary,
        ctm: ctmNums.length === 6 ? ctmNums : undefined,
        lineWidth,
        cap: parseCap(attr(child, "Cap")),
        join: parseJoin(attr(child, "Join")),
        miterLimit: Number.isFinite(miterLimitRaw) ? miterLimitRaw : undefined,
        dashPattern: dashPattern.length ? dashPattern : undefined,
        dashOffset: Number.isFinite(dashOffsetRaw) ? dashOffsetRaw : undefined,
        stroke,
        fill,
        strokeColor: parseOfdColor(strokeColorNode, stroke ? "#000000" : undefined),
        fillColor: parseOfdColor(fillColorNode, fill ? "#000000" : undefined),
        abbreviatedData,
        alpha: Number.isFinite(alphaRaw) ? Math.max(0, Math.min(1, alphaRaw / 255)) : undefined,
      });
    } else if (name === "TextObject") {
      const boundary = parseOfdBox(attr(child, "Boundary"), { x: 0, y: 0, w: 0, h: 0 });
      const ctmNums = parseNumbers(attr(child, "CTM"));
      const fontId = attr(child, "Font");
      const sizeRaw = Number(attr(child, "Size"));
      const size = Number.isFinite(sizeRaw) && sizeRaw > 0 ? sizeRaw : 3.5;
      const weightRaw = Number(attr(child, "Weight"));
      const hScaleRaw = Number(attr(child, "HScale"));
      const lineWidthRaw = Number(attr(child, "LineWidth"));
      const fillAttr = attr(child, "Fill");
      const strokeAttr = attr(child, "Stroke");
      const fillColorNode = findChild(child, "FillColor");
      const strokeColorNode = findChild(child, "StrokeColor");
      const fill = fillAttr !== undefined ? fillAttr !== "false" : true;
      const stroke = strokeAttr === "true";
      const alphaRaw = Number(attr(child, "Alpha"));

      const codes: OfdTextCode[] = [];
      for (const tc of findChildren(child, "TextCode")) {
        const text = tc.text;
        if (!text) continue;
        const x = Number(attr(tc, "X")) || 0;
        const y = Number(attr(tc, "Y")) || 0;
        const deltaX = expandOfdDelta(attr(tc, "DeltaX"));
        const deltaY = expandOfdDelta(attr(tc, "DeltaY"));
        codes.push({ x, y, deltaX, deltaY, text });
        textOut.push(text);
      }
      if (!codes.length) continue;

      objects.push({
        kind: "text",
        boundary,
        ctm: ctmNums.length === 6 ? ctmNums : undefined,
        fontId,
        size,
        weight: Number.isFinite(weightRaw) ? weightRaw : undefined,
        italic: attr(child, "Italic") === "true",
        hScale: Number.isFinite(hScaleRaw) && hScaleRaw > 0 ? hScaleRaw : undefined,
        fill,
        stroke,
        fillColor: parseOfdColor(fillColorNode, fill ? "#000000" : undefined),
        strokeColor: parseOfdColor(strokeColorNode, stroke ? "#000000" : undefined),
        lineWidth: Number.isFinite(lineWidthRaw) ? lineWidthRaw : undefined,
        codes,
        alpha: Number.isFinite(alphaRaw) ? Math.max(0, Math.min(1, alphaRaw / 255)) : undefined,
      });
    } else if (name === "ImageObject") {
      const boundary = parseOfdBox(attr(child, "Boundary"), { x: 0, y: 0, w: 0, h: 0 });
      const ctmNums = parseNumbers(attr(child, "CTM"));
      const resourceId = attr(child, "ResourceID") || "";
      const alphaRaw = Number(attr(child, "Alpha"));
      if (!resourceId) continue;
      objects.push({
        kind: "image",
        boundary,
        ctm: ctmNums.length === 6 ? ctmNums : undefined,
        resourceId,
        alpha: Number.isFinite(alphaRaw) ? Math.max(0, Math.min(1, alphaRaw / 255)) : undefined,
      });
    } else if (name === "PageBlock") {
      const boundaryAttr = attr(child, "Boundary");
      const ctmNums = parseNumbers(attr(child, "CTM"));
      const nested = parseLayerObjects(child, textOut);
      if (nested.length) {
        objects.push({
          kind: "block",
          boundary: boundaryAttr ? parseOfdBox(boundaryAttr) : undefined,
          ctm: ctmNums.length === 6 ? ctmNums : undefined,
          objects: nested,
        });
      }
    }
  }
  return objects;
}

function parseSinglePageXml(
  xml: XmlNode,
  defaultBox: OfdBox,
): {
  box: OfdBox;
  layers: OfdLayer[];
  templates: Array<{ id: string; zOrder: string }>;
  plainText: string;
} {
  const areaNode = findChild(xml, "Area");
  const boxNode = findChild(areaNode, "PhysicalBox") || findChild(areaNode, "ApplicationBox");
  const box = parseOfdBox(boxNode?.text, defaultBox);

  const templates: Array<{ id: string; zOrder: string }> = [];
  for (const tpl of findChildren(xml, "Template")) {
    const id = attr(tpl, "TemplateID");
    if (id) templates.push({ id, zOrder: (attr(tpl, "ZOrder") || "Background").toLowerCase() });
  }

  const layers: OfdLayer[] = [];
  const textParts: string[] = [];
  const contentNode = findChild(xml, "Content");
  for (const layerNode of findChildren(contentNode, "Layer")) {
    const zAttr = (attr(layerNode, "Type") || "").toLowerCase();
    const zOrder = zAttr === "foreground" ? 1 : zAttr === "background" ? -1 : 0;
    const objects = parseLayerObjects(layerNode, textParts);
    if (objects.length) layers.push({ zOrder, objects });
  }

  return {
    box,
    layers,
    templates,
    plainText: textParts.join(" ").replace(/\s+/g, " ").trim(),
  };
}

function findSignatureIndex(bytes: Uint8Array, signature: number[]): number {
  outer: for (let i = 0; i <= bytes.length - signature.length; i++) {
    for (let j = 0; j < signature.length; j++) {
      if (bytes[i + j] !== signature[j]) continue outer;
    }
    return i;
  }
  return -1;
}

function extractEmbeddedSeal(bytes: Uint8Array): { imageUrl?: string; zipBytes?: Uint8Array } | null {
  const pngAt = findSignatureIndex(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  if (pngAt >= 0) {
    return { imageUrl: `data:image/png;base64,${toBase64(bytes.subarray(pngAt))}` };
  }
  const jpgAt = findSignatureIndex(bytes, [0xff, 0xd8, 0xff]);
  if (jpgAt >= 0) {
    return { imageUrl: `data:image/jpeg;base64,${toBase64(bytes.subarray(jpgAt))}` };
  }
  const gifAt = findSignatureIndex(bytes, [0x47, 0x49, 0x46, 0x38]);
  if (gifAt >= 0) {
    return { imageUrl: `data:image/gif;base64,${toBase64(bytes.subarray(gifAt))}` };
  }
  const zipAt = findSignatureIndex(bytes, [0x50, 0x4b, 0x03, 0x04]);
  if (zipAt >= 0) {
    return { zipBytes: bytes.subarray(zipAt) };
  }
  return null;
}

export async function parseOfdDocument(bytes: Uint8Array): Promise<OfdDocument> {
  const zip = await JSZip.loadAsync(bytes);
  const lookup = buildZipLookup(zip);
  const ofdPath = lookup.resolve("", "OFD.xml");
  if (!ofdPath) {
    throw new Error("无效的 OFD 文件：缺少 OFD.xml。");
  }
  const ofdXmlText = await lookup.readText(ofdPath);
  const ofdRoot = ofdXmlText ? parseXml(ofdXmlText) : null;
  if (!ofdRoot) {
    throw new Error("OFD.xml 内容为空或损坏。");
  }

  const docBody = findChild(ofdRoot, "DocBody");
  if (!docBody) {
    throw new Error("OFD.xml 缺少 DocBody 节点。");
  }
  const docInfo = findChild(docBody, "DocInfo");
  const title = findChild(docInfo, "Title")?.text.trim() || undefined;
  const docRootRef = findChild(docBody, "DocRoot")?.text.trim();
  const docRootPath = docRootRef ? lookup.resolve(dirOf(ofdPath), docRootRef) : null;
  if (!docRootPath) {
    throw new Error("OFD 文件缺少主文档入口（DocRoot）。");
  }

  const docXmlText = await lookup.readText(docRootPath);
  const docRoot = docXmlText ? parseXml(docXmlText) : null;
  if (!docRoot) {
    throw new Error("主文档 Document.xml 内容为空或损坏。");
  }
  const docDir = dirOf(docRootPath);
  const commonData = findChild(docRoot, "CommonData");
  const pageArea = findChild(commonData, "PageArea");
  const defaultBox = parseOfdBox(
    findChild(pageArea, "PhysicalBox")?.text || findChild(pageArea, "ApplicationBox")?.text,
    { x: 0, y: 0, w: 210, h: 297 },
  );

  const fonts = new Map<string, OfdFont>();
  const medias = new Map<string, OfdMedia>();
  let hasUnsupportedMedia = false;
  let hasUnsupportedStamp = false;

  const resNodes = [
    ...findChildren(commonData, "PublicRes"),
    ...findChildren(commonData, "DocumentRes"),
  ];
  for (const resNode of resNodes) {
    const resRef = resNode.text.trim();
    const resPath = resRef ? lookup.resolve(docDir, resRef) : null;
    if (!resPath) continue;
    const resText = await lookup.readText(resPath);
    const resRoot = resText ? parseXml(resText) : null;
    if (!resRoot) continue;
    const resDir = dirOf(resPath);
    const baseLoc = attr(resRoot, "BaseLoc") || "";
    const mediaBaseDir = baseLoc ? (lookup.resolve(resDir, baseLoc) || `${resDir}/${baseLoc}`) : resDir;

    for (const fontsContainer of findChildren(resRoot, "Fonts")) {
      for (const fontNode of findChildren(fontsContainer, "Font")) {
        const id = attr(fontNode, "ID");
        const fontName = attr(fontNode, "FontName") || "";
        if (!id) continue;
        const familyName = attr(fontNode, "FamilyName") || undefined;
        const bold = attr(fontNode, "Bold") === "true";
        const italic = attr(fontNode, "Italic") === "true";
        const fontFileRef = findChild(fontNode, "FontFile")?.text.trim();
        let fontData: Uint8Array | undefined;
        if (fontFileRef) {
          const fontFilePath = lookup.resolve(mediaBaseDir, fontFileRef) || lookup.resolve(resDir, fontFileRef);
          if (fontFilePath) {
            fontData = (await lookup.readBytes(fontFilePath)) ?? undefined;
          }
        }
        fonts.set(id, { id, fontName, familyName, bold, italic, fontData });
      }
    }

    for (const mediasContainer of findChildren(resRoot, "MultiMedias")) {
      for (const mediaNode of findChildren(mediasContainer, "MultiMedia")) {
        const id = attr(mediaNode, "ID");
        if (!id) continue;
        const format = attr(mediaNode, "Format") || attr(mediaNode, "Type") || "";
        const mediaFileRef = findChild(mediaNode, "MediaFile")?.text.trim();
        if (!mediaFileRef) continue;
        const mediaFilePath = lookup.resolve(mediaBaseDir, mediaFileRef) || lookup.resolve(resDir, mediaFileRef);
        const raw = mediaFilePath ? await lookup.readBytes(mediaFilePath) : null;
        if (!raw) {
          hasUnsupportedMedia = true;
          medias.set(id, { id, mime: "", unsupported: true });
          continue;
        }
        const mime = detectImageMime(raw, format, mediaFilePath || mediaFileRef);
        if (!mime) {
          hasUnsupportedMedia = true;
          medias.set(id, { id, mime: "", unsupported: true });
          continue;
        }
        medias.set(id, {
          id,
          mime,
          dataUrl: `data:${mime};base64,${toBase64(raw)}`,
        });
      }
    }
  }

  const templatePages = new Map<string, ReturnType<typeof parseSinglePageXml>>();
  for (const tplNode of findChildren(commonData, "TemplatePage")) {
    const id = attr(tplNode, "ID");
    const loc = attr(tplNode, "BaseLoc");
    if (!id || !loc) continue;
    const tplPath = lookup.resolve(docDir, loc);
    const tplText = tplPath ? await lookup.readText(tplPath) : null;
    const tplXml = tplText ? parseXml(tplText) : null;
    if (tplXml) {
      templatePages.set(id, parseSinglePageXml(tplXml, defaultBox));
    }
  }

  const pagesNode = findChild(docRoot, "Pages");
  const pageRefs = findChildren(pagesNode, "Page").slice(0, MAX_OFD_PAGES);
  const pages: OfdPage[] = [];
  const pageById = new Map<string, OfdPage>();

  for (let i = 0; i < pageRefs.length; i++) {
    const refNode = pageRefs[i]!;
    const pageId = attr(refNode, "ID") || String(i + 1);
    const loc = attr(refNode, "BaseLoc");
    if (!loc) continue;
    const pagePath = lookup.resolve(docDir, loc);
    const pageText = pagePath ? await lookup.readText(pagePath) : null;
    const pageXml = pageText ? parseXml(pageText) : null;
    if (!pageXml) continue;

    const parsed = parseSinglePageXml(pageXml, defaultBox);
    const bgLayers: OfdLayer[] = [];
    const fgLayers: OfdLayer[] = [];
    const textChunks: string[] = [];

    for (const tplRef of parsed.templates) {
      const tpl = templatePages.get(tplRef.id);
      if (!tpl) continue;
      if (tpl.plainText) textChunks.push(tpl.plainText);
      if (tplRef.zOrder === "foreground") fgLayers.push(...tpl.layers);
      else bgLayers.push(...tpl.layers);
    }
    if (parsed.plainText) textChunks.push(parsed.plainText);

    const page: OfdPage = {
      id: pageId,
      index: pages.length,
      box: parsed.box,
      layers: [...bgLayers, ...parsed.layers, ...fgLayers].sort((a, b) => a.zOrder - b.zOrder),
      stamps: [],
      plainText: textChunks.join(" ").replace(/\s+/g, " ").trim(),
    };
    pages.push(page);
    pageById.set(pageId, page);
  }

  const sigsRef = findChild(docBody, "Signatures")?.text.trim();
  const sigsPath = sigsRef ? lookup.resolve(dirOf(ofdPath), sigsRef) : null;
  if (sigsPath) {
    const sigsText = await lookup.readText(sigsPath);
    const sigsXml = sigsText ? parseXml(sigsText) : null;
    const sigNodes = findChildren(sigsXml, "Signature");
    for (const sigEntry of sigNodes) {
      const sigLoc = attr(sigEntry, "BaseLoc");
      if (!sigLoc) continue;
      const sigPath = lookup.resolve(dirOf(sigsPath), sigLoc);
      const sigText = sigPath ? await lookup.readText(sigPath) : null;
      const sigXml = sigText ? parseXml(sigText) : null;
      if (!sigXml) continue;
      const signedInfo = findChild(sigXml, "SignedInfo");
      const sealNode = findChild(signedInfo, "Seal");
      const sealLoc = findChild(sealNode, "BaseLoc")?.text.trim()
        || findChild(sigXml, "SignedValue")?.text.trim();
      const sealPath = sealLoc ? lookup.resolve(dirOf(sigPath!), sealLoc) : null;
      const sealRaw = sealPath ? await lookup.readBytes(sealPath) : null;

      let stampImageUrl: string | undefined;
      if (sealRaw) {
        const extracted = extractEmbeddedSeal(sealRaw);
        if (extracted?.imageUrl) {
          stampImageUrl = extracted.imageUrl;
        } else {
          hasUnsupportedStamp = true;
        }
      }

      for (const annot of findChildren(signedInfo, "StampAnnot")) {
        const pageRef = attr(annot, "PageRef");
        const boundary = parseOfdBox(attr(annot, "Boundary"), { x: 0, y: 0, w: 0, h: 0 });
        if (!pageRef || boundary.w <= 0 || boundary.h <= 0) continue;
        const targetPage = pageById.get(pageRef);
        if (!targetPage) continue;
        if (stampImageUrl) {
          targetPage.stamps.push({ boundary, imageUrl: stampImageUrl });
        } else if (sealRaw) {
          hasUnsupportedStamp = true;
        }
      }
    }
  }

  return {
    pages,
    fonts,
    medias,
    title,
    hasUnsupportedStamp,
    hasUnsupportedMedia,
  };
}

function buildSnippet(text: string, start: number, end: number): string {
  const left = Math.max(0, start - 18);
  const right = Math.min(text.length, end + 26);
  return `${left > 0 ? "…" : ""}${text.slice(left, right)}${right < text.length ? "…" : ""}`;
}

export function searchOfdPages(
  doc: OfdDocument,
  query: string,
  matchCase = false,
): OfdSearchHit[] {
  const trimmed = query.trim();
  if (!trimmed) return [];
  const needle = matchCase ? trimmed : trimmed.toLowerCase();
  const hits: OfdSearchHit[] = [];

  for (const page of doc.pages) {
    if (!page.plainText) continue;
    const haystack = matchCase ? page.plainText : page.plainText.toLowerCase();
    let offset = 0;
    while (offset < haystack.length) {
      const idx = haystack.indexOf(needle, offset);
      if (idx < 0) break;
      const end = idx + needle.length;
      hits.push({
        pageIndex: page.index,
        matchStart: idx,
        matchEnd: end,
        snippet: buildSnippet(page.plainText, idx, end),
      });
      if (hits.length >= 500) return hits;
      offset = Math.max(end, idx + 1);
    }
  }
  return hits;
}
