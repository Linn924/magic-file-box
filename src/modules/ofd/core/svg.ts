import {
  ofdPathToSvg,
  type OfdBox,
  type OfdDocument,
  type OfdFont,
  type OfdObject,
} from "./parser";

function escXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function fmt(n: number): string {
  return Number.isFinite(n) ? Number(n.toFixed(4)).toString() : "0";
}

function ctmAttr(boundary: OfdBox | undefined, ctm: number[] | undefined): string {
  const parts: string[] = [];
  if (boundary && (boundary.x !== 0 || boundary.y !== 0)) {
    parts.push(`translate(${fmt(boundary.x)} ${fmt(boundary.y)})`);
  }
  if (ctm && ctm.length === 6) {
    parts.push(`matrix(${ctm.map(fmt).join(" ")})`);
  }
  return parts.length ? ` transform="${parts.join(" ")}"` : "";
}

function resolveFontFamily(font: OfdFont | undefined, fontAliases?: ReadonlyMap<string, string>): string {
  if (!font) return "'SimSun', 'NSimSun', 'Microsoft YaHei', serif";
  const alias = fontAliases?.get(font.id);
  const raw = font.fontName || font.familyName || "";
  const lower = raw.toLowerCase();
  const base = alias ? `'${alias}', ` : "";
  if (lower.includes("simsun") || raw.includes("宋体") || lower.includes("song")) {
    return `${base}'SimSun', '宋体', 'NSimSun', serif`;
  }
  if (lower.includes("kaiti") || raw.includes("楷体") || lower.includes("kai")) {
    return `${base}'KaiTi', '楷体', '楷体_GB2312', serif`;
  }
  if (lower.includes("fangsong") || raw.includes("仿宋")) {
    return `${base}'FangSong', '仿宋', '仿宋_GB2312', serif`;
  }
  if (lower.includes("simhei") || raw.includes("黑体") || lower.includes("yahei") || raw.includes("微软雅黑")) {
    return `${base}'SimHei', '黑体', 'Microsoft YaHei', sans-serif`;
  }
  if (lower.includes("courier")) {
    return `${base}'Courier New', 'SimSun', monospace`;
  }
  if (raw) {
    return `${base}'${raw.replace(/['"]/g, "")}', 'SimSun', 'Microsoft YaHei', sans-serif`;
  }
  return `${base}'SimSun', 'Microsoft YaHei', sans-serif`;
}

function renderObject(
  obj: OfdObject,
  doc: OfdDocument,
  fontAliases?: ReadonlyMap<string, string>,
): string {
  if (obj.kind === "block") {
    const tf = ctmAttr(obj.boundary, obj.ctm);
    const children = obj.objects.map((child) => renderObject(child, doc, fontAliases)).join("");
    return `<g${tf}>${children}</g>`;
  }

  if (obj.kind === "path") {
    const d = ofdPathToSvg(obj.abbreviatedData);
    if (!d) return "";
    const tf = ctmAttr(obj.boundary, obj.ctm);
    const attrs: string[] = [`d="${escXml(d)}"`];
    if (obj.fill && obj.fillColor) {
      attrs.push(`fill="${escXml(obj.fillColor.css)}"`);
      if (obj.fillColor.opacity < 1) attrs.push(`fill-opacity="${fmt(obj.fillColor.opacity)}"`);
    } else {
      attrs.push(`fill="none"`);
    }
    if (obj.stroke && obj.strokeColor && obj.lineWidth > 0) {
      attrs.push(`stroke="${escXml(obj.strokeColor.css)}"`);
      attrs.push(`stroke-width="${fmt(obj.lineWidth)}"`);
      if (obj.strokeColor.opacity < 1) attrs.push(`stroke-opacity="${fmt(obj.strokeColor.opacity)}"`);
      if (obj.cap !== "butt") attrs.push(`stroke-linecap="${obj.cap}"`);
      if (obj.join !== "miter") attrs.push(`stroke-linejoin="${obj.join}"`);
      if (obj.miterLimit !== undefined) attrs.push(`stroke-miterlimit="${fmt(obj.miterLimit)}"`);
      if (obj.dashPattern?.length) attrs.push(`stroke-dasharray="${obj.dashPattern.map(fmt).join(" ")}"`);
      if (obj.dashOffset !== undefined) attrs.push(`stroke-dashoffset="${fmt(obj.dashOffset)}"`);
    } else {
      attrs.push(`stroke="none"`);
    }
    if (obj.alpha !== undefined && obj.alpha < 1) {
      attrs.push(`opacity="${fmt(obj.alpha)}"`);
    }
    return `<path${tf} ${attrs.join(" ")}/>`;
  }

  if (obj.kind === "image") {
    const media = doc.medias.get(obj.resourceId);
    if (!media?.dataUrl) return "";
    const tf = ctmAttr(obj.boundary, obj.ctm);
    const w = obj.ctm ? "1" : fmt(obj.boundary.w);
    const h = obj.ctm ? "1" : fmt(obj.boundary.h);
    const alphaAttr = obj.alpha !== undefined && obj.alpha < 1 ? ` opacity="${fmt(obj.alpha)}"` : "";
    return `<image${tf} href="${escXml(media.dataUrl)}" x="0" y="0" width="${w}" height="${h}" preserveAspectRatio="none"${alphaAttr}/>`;
  }

  const font = obj.fontId ? doc.fonts.get(obj.fontId) : undefined;
  const family = resolveFontFamily(font, fontAliases);
  const weight = obj.weight ?? (font?.bold ? 700 : 400);
  const italic = obj.italic ?? font?.italic ?? false;
  const parts: string[] = [];
  const tf = ctmAttr(obj.boundary, obj.ctm);
  const fillCss = obj.fill && obj.fillColor ? obj.fillColor.css : "none";
  const fillOp = obj.fill && obj.fillColor && obj.fillColor.opacity < 1 ? ` fill-opacity="${fmt(obj.fillColor.opacity)}"` : "";
  const strokeCss = obj.stroke && obj.strokeColor ? ` stroke="${escXml(obj.strokeColor.css)}" stroke-width="${fmt(obj.lineWidth ?? 0.2)}"` : "";
  const alphaAttr = obj.alpha !== undefined && obj.alpha < 1 ? ` opacity="${fmt(obj.alpha)}"` : "";
  const hScale = obj.hScale && obj.hScale !== 1 ? ` transform="scale(${fmt(obj.hScale)} 1)"` : "";

  for (const code of obj.codes) {
    const chars = Array.from(code.text);
    const xs: string[] = [];
    const ys: string[] = [];
    let cx = code.x;
    let cy = code.y;
    for (let i = 0; i < chars.length; i++) {
      xs.push(fmt(cx));
      ys.push(fmt(cy));
      const dx = code.deltaX[i];
      const dy = code.deltaY[i];
      if (dx !== undefined) cx += dx;
      if (dy !== undefined) cy += dy;
    }
    const usePerGlyph = code.deltaX.length > 0 || code.deltaY.length > 0;
    const posAttrs = usePerGlyph
      ? `x="${xs.join(" ")}" y="${ys.join(" ")}"`
      : `x="${fmt(code.x)}" y="${fmt(code.y)}"`;
    parts.push(
      `<text ${posAttrs}${hScale} font-family="${escXml(family)}" font-size="${fmt(obj.size)}" font-weight="${weight}"${italic ? ' font-style="italic"' : ""} fill="${escXml(fillCss)}"${fillOp}${strokeCss}${alphaAttr} xml:space="preserve">${escXml(code.text)}</text>`,
    );
  }

  return `<g${tf}>${parts.join("")}</g>`;
}

export function renderOfdPageSvg(
  doc: OfdDocument,
  pageIndex: number,
  fontAliases?: ReadonlyMap<string, string>,
): string {
  const page = doc.pages[pageIndex];
  if (!page) return "";
  const { x, y, w, h } = page.box;
  const content: string[] = [
    `<rect x="${fmt(x)}" y="${fmt(y)}" width="${fmt(w)}" height="${fmt(h)}" fill="#ffffff"/>`,
  ];

  for (const layer of page.layers) {
    for (const obj of layer.objects) {
      const rendered = renderObject(obj, doc, fontAliases);
      if (rendered) content.push(rendered);
    }
  }

  for (const stamp of page.stamps) {
    if (stamp.imageUrl) {
      content.push(
        `<image href="${escXml(stamp.imageUrl)}" x="${fmt(stamp.boundary.x)}" y="${fmt(stamp.boundary.y)}" width="${fmt(stamp.boundary.w)}" height="${fmt(stamp.boundary.h)}" preserveAspectRatio="xMidYMid meet"/>`,
      );
    }
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${fmt(x)} ${fmt(y)} ${fmt(w)} ${fmt(h)}">${content.join("")}</svg>`;
}
