import { SaxesParser } from "saxes";

export interface XmlNode {
  tag: string;
  localName: string;
  attrs: Record<string, string>;
  children: XmlNode[];
  text: string;
}

function stripPrefix(name: string): string {
  const idx = name.indexOf(":");
  return idx >= 0 ? name.slice(idx + 1) : name;
}

export function parseXml(source: string): XmlNode | null {
  const trimmed = source.replace(/^\uFEFF/, "").trim();
  if (!trimmed) return null;

  const parser = new SaxesParser({ xmlns: false });
  const stack: XmlNode[] = [];
  let root: XmlNode | null = null;
  let parseError: Error | undefined;

  parser.on("error", (err) => {
    if (!parseError) parseError = err;
  });

  parser.on("opentag", (tag) => {
    const attrs: Record<string, string> = {};
    for (const [key, val] of Object.entries(tag.attributes)) {
      attrs[key] = typeof val === "string" ? val : (val as { value: string }).value;
    }
    const node: XmlNode = {
      tag: tag.name,
      localName: stripPrefix(tag.name),
      attrs,
      children: [],
      text: "",
    };
    if (stack.length) {
      stack[stack.length - 1]!.children.push(node);
    } else {
      root = node;
    }
    stack.push(node);
  });

  parser.on("text", (text) => {
    const top = stack[stack.length - 1];
    if (top) top.text += text;
  });

  parser.on("cdata", (cdata) => {
    const top = stack[stack.length - 1];
    if (top) top.text += cdata;
  });

  parser.on("closetag", () => {
    stack.pop();
  });

  try {
    parser.write(trimmed).close();
  } catch (err) {
    if (!parseError) {
      parseError = err instanceof Error ? err : new Error(String(err));
    }
  }
  if (parseError) {
    throw new Error(`OFD XML 解析失败：${parseError.message}`);
  }
  return root;
}

export function findChild(node: XmlNode | null | undefined, localName: string): XmlNode | undefined {
  if (!node) return undefined;
  const target = localName.toLowerCase();
  return node.children.find((child) => child.localName.toLowerCase() === target);
}

export function findChildren(node: XmlNode | null | undefined, localName: string): XmlNode[] {
  if (!node) return [];
  const target = localName.toLowerCase();
  return node.children.filter((child) => child.localName.toLowerCase() === target);
}

export function attr(node: XmlNode | null | undefined, name: string): string | undefined {
  if (!node) return undefined;
  if (Object.hasOwn(node.attrs, name)) return node.attrs[name];
  const lower = name.toLowerCase();
  for (const [k, v] of Object.entries(node.attrs)) {
    if (stripPrefix(k).toLowerCase() === lower) return v;
  }
  return undefined;
}
