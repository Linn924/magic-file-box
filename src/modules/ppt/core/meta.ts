import JSZip from "jszip";
import type { Slide, SlideElement, TextBody } from "@web-ppt/core";

export interface SlideMeta {
  index: number;
  text: string;
}

export interface SlideSearchHit {
  slideIndex: number;
  matchStart: number;
  matchEnd: number;
  snippet: string;
}

const MAX_SEARCH_HITS = 500;

function decodeXmlEntities(text: string): string {
  return text
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_m, dec) => String.fromCodePoint(Number(dec)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex) => String.fromCodePoint(parseInt(hex, 16)));
}

function extractParagraphRuns(xmlFragment: string): string[] {
  const lines: string[] = [];
  const paragraphs = xmlFragment.match(/<a:p\b[\s\S]*?<\/a:p>/g);
  const blocks = paragraphs && paragraphs.length ? paragraphs : [xmlFragment];
  for (const block of blocks) {
    let line = "";
    const tokens = block.match(/<a:t\b[^>]*>[\s\S]*?<\/a:t>|<a:br\b[^>]*\/>|<a:tab\b[^>]*\/>/g);
    if (!tokens) continue;
    for (const token of tokens) {
      if (token.startsWith("<a:br")) {
        line += " ";
      } else if (token.startsWith("<a:tab")) {
        line += "\t";
      } else {
        const inner = token.replace(/^<a:t\b[^>]*>/, "").replace(/<\/a:t>$/, "");
        line += decodeXmlEntities(inner);
      }
    }
    const trimmed = line.replace(/\s+/g, " ").trim();
    if (trimmed) lines.push(trimmed);
  }
  return lines;
}

export function extractXmlSlideText(xml: string): string {
  if (!xml) return "";
  return extractParagraphRuns(xml).join("\n");
}

export async function extractPptxSlidesMeta(
  bytes: Uint8Array,
  slidePaths: readonly string[],
): Promise<SlideMeta[]> {
  const zip = await JSZip.loadAsync(bytes);
  const metas: SlideMeta[] = [];
  for (let i = 0; i < slidePaths.length; i++) {
    const slidePath = slidePaths[i].replace(/^\/+/, "");
    const slideEntry = zip.file(slidePath);
    const slideXml = slideEntry ? await slideEntry.async("string") : "";
    const text = extractXmlSlideText(slideXml);
    metas.push({ index: i, text });
  }
  return metas;
}

function extractTextBody(body: TextBody | null | undefined): string {
  if (!body) return "";
  const lines: string[] = [];
  for (const paragraph of body.paragraphs) {
    const text = paragraph.runs.map((run) => run.text || "").join("").trim();
    if (text) lines.push(text);
  }
  return lines.join("\n");
}

function collectElementText(el: SlideElement, out: string[]): void {
  if (el.kind === "shape") {
    const text = extractTextBody(el.text);
    if (text) out.push(text);
  } else if (el.kind === "group") {
    for (const child of el.children) collectElementText(child, out);
  } else if (el.kind === "table") {
    for (const row of el.rows) {
      for (const cell of row.cells) {
        if (cell.merged) continue;
        const text = extractTextBody(cell.text);
        if (text) out.push(text);
      }
    }
  }
}

export function extractWebPptSlideText(slide: Slide): string {
  const parts: string[] = [];
  for (const el of slide.elements) collectElementText(el, parts);
  return parts.join("\n");
}

function buildSnippet(text: string, start: number, end: number): string {
  const flat = text.replace(/\s+/g, " ");
  const left = Math.max(0, start - 20);
  const right = Math.min(flat.length, end + 28);
  const prefix = left > 0 ? "…" : "";
  const suffix = right < flat.length ? "…" : "";
  return `${prefix}${flat.slice(left, right)}${suffix}`;
}

export function searchSlides(
  slides: readonly SlideMeta[],
  query: string,
  matchCase = false,
): SlideSearchHit[] {
  const trimmed = query.trim();
  if (!trimmed) return [];
  const needle = matchCase ? trimmed : trimmed.toLowerCase();
  const hits: SlideSearchHit[] = [];

  for (const slide of slides) {
    const content = slide.text;
    if (!content) continue;
    const haystack = matchCase ? content : content.toLowerCase();
    let offset = 0;
    while (offset < haystack.length) {
      const found = haystack.indexOf(needle, offset);
      if (found < 0) break;
      const end = found + needle.length;
      hits.push({
        slideIndex: slide.index,
        matchStart: found,
        matchEnd: end,
        snippet: buildSnippet(content, found, end),
      });
      if (hits.length >= MAX_SEARCH_HITS) return hits;
      offset = Math.max(end, found + 1);
    }
  }
  return hits;
}
