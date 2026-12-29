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
    ALLOWED_URI_REGEXP: /^data:image\//i,
    RETURN_DOM_FRAGMENT: true,
  });
  return clean.querySelector("svg");
}
