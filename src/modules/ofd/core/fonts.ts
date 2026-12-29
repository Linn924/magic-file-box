import DOMPurify from "dompurify";
import type { OfdDocument } from "./parser";

export interface MountedOfdFonts {
  aliases: Map<string, string>;
  styleEl?: HTMLStyleElement;
  dispose(): void;
}

export function mountOfdFonts(doc: OfdDocument, targetHead: HTMLElement): MountedOfdFonts {
  const aliases = new Map<string, string>();
  const urls: string[] = [];
  const rules: string[] = [];

  for (const font of doc.fonts.values()) {
    if (!font.fontData?.byteLength) continue;
    const url = URL.createObjectURL(new Blob([font.fontData.slice().buffer]));
    urls.push(url);
    const alias = `ofd-embedded-${font.id}-${urls.length}`;
    aliases.set(font.id, alias);
    rules.push(`@font-face{font-family:'${alias}';src:url('${url}');font-display:swap;}`);
  }

  let styleEl: HTMLStyleElement | undefined;
  if (rules.length) {
    styleEl = document.createElement("style");
    styleEl.textContent = rules.join("\n");
    targetHead.append(styleEl);
  }

  return {
    aliases,
    styleEl,
    dispose() {
      styleEl?.remove();
      for (const url of urls) URL.revokeObjectURL(url);
      urls.length = 0;
      aliases.clear();
    },
  };
}

export function sanitizeOfdSvg(svgMarkup: string): SVGSVGElement | null {
  const clean = DOMPurify.sanitize(svgMarkup, {
    USE_PROFILES: { svg: true, svgFilters: true },
    ADD_ATTR: ["xml:space"],
    FORBID_TAGS: ["script", "foreignObject", "a", "animate", "animateTransform", "set"],
    FORBID_ATTR: ["onload", "onclick", "onerror", "onmouseover"],
    RETURN_DOM_FRAGMENT: true,
  });
  const svg = clean.querySelector("svg");
  if (!svg) return null;
  for (const el of svg.querySelectorAll("*")) {
    for (const item of Array.from(el.attributes)) {
      if (
        (item.name === "href" || item.name === "xlink:href") &&
        !/^data:image\/(png|jpeg|jpg|gif|webp|bmp);base64,/i.test(item.value.trim())
      ) {
        el.removeAttribute(item.name);
      } else if (item.name === "style" && /url\s*\(/i.test(item.value)) {
        el.removeAttribute(item.name);
      }
    }
  }
  return svg;
}
