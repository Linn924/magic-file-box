export const MAX_TIFF_PAGES = 500;
const MAX_TIFF_PIXELS = 64_000_000;

export interface TiffPageDir {
  index: number;
  width: number;
  height: number;
  bitsPerSample: number[];
  samplesPerPixel: number;
  compression: number;
  photometric: number;
  planarConfig: number;
  predictor: number;
  rowsPerStrip: number;
  stripOffsets: number[];
  stripByteCounts: number[];
  tileWidth: number;
  tileLength: number;
  tileOffsets: number[];
  tileByteCounts: number[];
  colorMap?: number[];
  t4Options: number;
  jpegTables?: Uint8Array;
  extraSamples: number[];
}

export interface TiffDocument {
  bytes: Uint8Array;
  littleEndian: boolean;
  pages: TiffPageDir[];
}

export interface DecodedTiffPage {
  width: number;
  height: number;
  rgba: Uint8ClampedArray;
}

const TYPE_SIZES: Record<number, number> = {
  1: 1,
  2: 1,
  3: 2,
  4: 4,
  5: 8,
  6: 1,
  7: 1,
  8: 2,
  9: 4,
  10: 8,
  11: 4,
  12: 8,
};

function readNumbers(
  view: DataView,
  bytes: Uint8Array,
  littleEndian: boolean,
  type: number,
  count: number,
  valueOffsetBytes: number,
): number[] {
  const unitSize = TYPE_SIZES[type] ?? 1;
  const totalBytes = unitSize * count;
  const offset =
    totalBytes <= 4
      ? valueOffsetBytes
      : view.getUint32(valueOffsetBytes, littleEndian);
  if (offset < 0 || offset + totalBytes > bytes.byteLength) return [];

  const out: number[] = [];
  for (let i = 0; i < count; i++) {
    const pos = offset + i * unitSize;
    switch (type) {
      case 1:
      case 2:
      case 7:
        out.push(view.getUint8(pos));
        break;
      case 6:
        out.push(view.getInt8(pos));
        break;
      case 3:
        out.push(view.getUint16(pos, littleEndian));
        break;
      case 8:
        out.push(view.getInt16(pos, littleEndian));
        break;
      case 4:
        out.push(view.getUint32(pos, littleEndian));
        break;
      case 9:
        out.push(view.getInt32(pos, littleEndian));
        break;
      case 5: {
        const num = view.getUint32(pos, littleEndian);
        const den = view.getUint32(pos + 4, littleEndian);
        out.push(den ? num / den : 0);
        break;
      }
      default:
        out.push(view.getUint8(pos));
        break;
    }
  }
  return out;
}

export function parseTiffDocument(bytes: Uint8Array): TiffDocument {
  if (bytes.byteLength < 8) {
    throw new Error("无效的 TIFF 文件：文件头过短。");
  }
  const b0 = bytes[0];
  const b1 = bytes[1];
  let littleEndian: boolean;
  if (b0 === 0x49 && b1 === 0x49) littleEndian = true;
  else if (b0 === 0x4d && b1 === 0x4d) littleEndian = false;
  else throw new Error("无效的 TIFF 文件头标记。");

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const magic = view.getUint16(2, littleEndian);
  if (magic !== 42) {
    throw new Error(`不支持的 TIFF 格式版本（${magic}）。`);
  }

  let nextIfd = view.getUint32(4, littleEndian);
  const seenIfd = new Set<number>();
  const pages: TiffPageDir[] = [];

  while (nextIfd > 0 && pages.length < MAX_TIFF_PAGES) {
    if (seenIfd.has(nextIfd) || nextIfd + 2 > bytes.byteLength) break;
    seenIfd.add(nextIfd);

    const entryCount = view.getUint16(nextIfd, littleEndian);
    const entriesStart = nextIfd + 2;
    const nextIfdPos = entriesStart + entryCount * 12;
    if (nextIfdPos + 4 > bytes.byteLength) break;

    const tags = new Map<number, number[]>();
    for (let i = 0; i < entryCount; i++) {
      const base = entriesStart + i * 12;
      const tag = view.getUint16(base, littleEndian);
      const type = view.getUint16(base + 2, littleEndian);
      const count = view.getUint32(base + 4, littleEndian);
      tags.set(tag, readNumbers(view, bytes, littleEndian, type, count, base + 8));
    }

    const width = tags.get(256)?.[0] ?? 0;
    const height = tags.get(257)?.[0] ?? 0;
    if (width > 0 && height > 0) {
      const samplesPerPixel = tags.get(277)?.[0] ?? 1;
      const rawBps = tags.get(258);
      const bitsPerSample = rawBps?.length
        ? rawBps
        : Array.from({ length: samplesPerPixel }, () => 1);
      const jpegRaw = tags.get(347);
      pages.push({
        index: pages.length,
        width,
        height,
        bitsPerSample,
        samplesPerPixel,
        compression: tags.get(259)?.[0] ?? 1,
        photometric: tags.get(262)?.[0] ?? 1,
        planarConfig: tags.get(284)?.[0] ?? 1,
        predictor: tags.get(317)?.[0] ?? 1,
        rowsPerStrip: tags.get(278)?.[0] ?? height,
        stripOffsets: tags.get(273) ?? [],
        stripByteCounts: tags.get(279) ?? [],
        tileWidth: tags.get(322)?.[0] ?? 0,
        tileLength: tags.get(323)?.[0] ?? 0,
        tileOffsets: tags.get(324) ?? [],
        tileByteCounts: tags.get(325) ?? [],
        colorMap: tags.get(320),
        t4Options: tags.get(292)?.[0] ?? 0,
        jpegTables: jpegRaw?.length ? Uint8Array.from(jpegRaw) : undefined,
        extraSamples: tags.get(338) ?? [],
      });
    }

    nextIfd = view.getUint32(nextIfdPos, littleEndian);
  }

  if (!pages.length) {
    throw new Error("TIFF 文件中不包含有效图像页。");
  }
  return { bytes, littleEndian, pages };
}

function decompressPackBits(src: Uint8Array, expectedBytes: number): Uint8Array {
  const out = new Uint8Array(expectedBytes);
  let inPos = 0;
  let outPos = 0;
  while (inPos < src.length && outPos < expectedBytes) {
    const raw = src[inPos++]!;
    const n = raw > 127 ? raw - 256 : raw;
    if (n >= 0) {
      const count = n + 1;
      for (let i = 0; i < count && inPos < src.length && outPos < expectedBytes; i++) {
        out[outPos++] = src[inPos++]!;
      }
    } else if (n !== -128) {
      const count = 1 - n;
      if (inPos >= src.length) break;
      const val = src[inPos++]!;
      for (let i = 0; i < count && outPos < expectedBytes; i++) {
        out[outPos++] = val;
      }
    }
  }
  return out.subarray(0, outPos);
}

function decompressLzw(src: Uint8Array, expectedBytes: number): Uint8Array {
  const CLEAR = 256;
  const EOI = 257;
  const out = new Uint8Array(expectedBytes);
  let outPos = 0;

  let bitBuf = 0;
  let bitCount = 0;
  let srcPos = 0;
  const readCode = (width: number): number => {
    while (bitCount < width) {
      if (srcPos >= src.length) return EOI;
      bitBuf = (bitBuf << 8) | src[srcPos++]!;
      bitCount += 8;
    }
    bitCount -= width;
    const code = (bitBuf >>> bitCount) & ((1 << width) - 1);
    bitBuf &= (1 << bitCount) - 1;
    return code;
  };

  let codeSize = 9;
  const prefix = new Int32Array(4096);
  const suffix = new Uint8Array(4096);
  const stack = new Uint8Array(4096);
  let nextCode = 258;
  const reset = () => {
    codeSize = 9;
    nextCode = 258;
    for (let i = 0; i < 256; i++) {
      prefix[i] = -1;
      suffix[i] = i;
    }
  };
  reset();

  let oldCode = -1;
  while (outPos < expectedBytes) {
    const code = readCode(codeSize);
    if (code === EOI) break;
    if (code === CLEAR) {
      reset();
      oldCode = -1;
      continue;
    }

    let inCode = code;
    let sp = 0;
    if (code >= nextCode) {
      if (oldCode < 0) break;
      let firstChar = oldCode;
      while (firstChar >= 256) firstChar = prefix[firstChar]!;
      stack[sp++] = suffix[firstChar]!;
      inCode = oldCode;
    }
    while (inCode >= 256) {
      if (sp >= stack.length) break;
      stack[sp++] = suffix[inCode]!;
      inCode = prefix[inCode]!;
    }
    stack[sp++] = suffix[inCode]!;
    const firstByte = stack[sp - 1]!;

    while (sp > 0 && outPos < expectedBytes) {
      out[outPos++] = stack[--sp]!;
    }

    if (oldCode >= 0 && nextCode < 4096) {
      prefix[nextCode] = oldCode;
      suffix[nextCode] = firstByte;
      nextCode++;
      // TIFF LZW early-change bit width increment
      if (nextCode === 511) codeSize = 10;
      else if (nextCode === 1023) codeSize = 11;
      else if (nextCode === 2047) codeSize = 12;
    }
    oldCode = code;
  }

  return out.subarray(0, outPos);
}

async function decompressDeflate(src: Uint8Array, expectedBytes: number): Promise<Uint8Array> {
  if (typeof DecompressionStream !== "undefined") {
    const ds = new DecompressionStream("deflate");
    const writer = ds.writable.getWriter();
    void writer.write(src.slice().buffer).then(() => writer.close(), () => {});
    const reader = ds.readable.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (value) {
        chunks.push(value);
        total += value.byteLength;
        if (total > expectedBytes * 2 + 1024 * 1024) break;
      }
    }
    const merged = new Uint8Array(Math.min(total, expectedBytes));
    let offset = 0;
    for (const c of chunks) {
      const slice = c.subarray(0, merged.length - offset);
      merged.set(slice, offset);
      offset += slice.length;
      if (offset >= merged.length) break;
    }
    return merged;
  }
  const proc = (globalThis as { process?: { getBuiltinModule?: (id: string) => unknown } }).process;
  const zlib = proc?.getBuiltinModule?.("zlib") as { inflateSync?: (b: Uint8Array) => Uint8Array } | undefined;
  if (zlib?.inflateSync) {
    const inflated = zlib.inflateSync(src);
    return new Uint8Array(inflated.subarray(0, expectedBytes));
  }
  throw new Error("当前运行环境不支持 Deflate 压缩 TIFF。");
}

// CCITT Modified Huffman / Group 3 / Group 4 B&W decoder tables
const CCITT_WHITE_TERM: Array<[number, number, number]> = [
  [0x35, 8, 0], [0x07, 6, 1], [0x07, 4, 2], [0x08, 4, 3], [0x0b, 4, 4], [0x0c, 4, 5],
  [0x0e, 4, 6], [0x0f, 4, 7], [0x13, 5, 8], [0x14, 5, 9], [0x07, 5, 10], [0x08, 5, 11],
  [0x08, 6, 12], [0x03, 6, 13], [0x34, 6, 14], [0x35, 6, 15], [0x2a, 6, 16], [0x2b, 6, 17],
  [0x27, 7, 18], [0x0c, 7, 19], [0x08, 7, 20], [0x17, 7, 21], [0x03, 7, 22], [0x04, 7, 23],
  [0x28, 7, 24], [0x2b, 7, 25], [0x13, 7, 26], [0x24, 7, 27], [0x18, 7, 28], [0x02, 8, 29],
  [0x03, 8, 30], [0x1a, 8, 31], [0x1b, 8, 32], [0x12, 8, 33], [0x13, 8, 34], [0x14, 8, 35],
  [0x15, 8, 36], [0x16, 8, 37], [0x17, 8, 38], [0x28, 8, 39], [0x29, 8, 40], [0x2a, 8, 41],
  [0x2b, 8, 42], [0x2c, 8, 43], [0x2d, 8, 44], [0x04, 8, 45], [0x05, 8, 46], [0x0a, 8, 47],
  [0x0b, 8, 48], [0x52, 8, 49], [0x53, 8, 50], [0x54, 8, 51], [0x55, 8, 52], [0x24, 8, 53],
  [0x25, 8, 54], [0x58, 8, 55], [0x59, 8, 56], [0x5a, 8, 57], [0x5b, 8, 58], [0x4a, 8, 59],
  [0x4b, 8, 60], [0x32, 8, 61], [0x33, 8, 62], [0x34, 8, 63],
];
const CCITT_WHITE_MAKEUP: Array<[number, number, number]> = [
  [0x1b, 5, 64], [0x12, 5, 128], [0x17, 6, 192], [0x37, 7, 256], [0x36, 8, 320],
  [0x37, 8, 384], [0x64, 8, 448], [0x65, 8, 512], [0x68, 8, 576], [0x67, 8, 640],
  [0xcc, 9, 704], [0xcd, 9, 768], [0xd2, 9, 832], [0xd3, 9, 896], [0xd4, 9, 960],
  [0xd5, 9, 1024], [0xd6, 9, 1088], [0xd7, 9, 1152], [0xd8, 9, 1216], [0xd9, 9, 1280],
  [0xda, 9, 1344], [0xdb, 9, 1408], [0x98, 9, 1472], [0x99, 9, 1536], [0x9a, 9, 1600],
  [0x18, 6, 1664], [0x9b, 9, 1728],
];
const CCITT_BLACK_TERM: Array<[number, number, number]> = [
  [0x37, 10, 0], [0x02, 3, 1], [0x03, 2, 2], [0x02, 2, 3], [0x03, 3, 4], [0x03, 4, 5],
  [0x02, 4, 6], [0x03, 5, 7], [0x05, 6, 8], [0x04, 6, 9], [0x04, 7, 10], [0x05, 7, 11],
  [0x07, 7, 12], [0x04, 8, 13], [0x07, 8, 14], [0x18, 9, 15], [0x17, 10, 16], [0x18, 10, 17],
  [0x08, 10, 18], [0x67, 11, 19], [0x68, 11, 20], [0x6c, 11, 21], [0x37, 11, 22], [0x28, 11, 23],
  [0x17, 11, 24], [0x18, 11, 25], [0xca, 12, 26], [0xcb, 12, 27], [0xcc, 12, 28], [0xcd, 12, 29],
  [0x68, 12, 30], [0x69, 12, 31], [0x6a, 12, 32], [0x6b, 12, 33], [0xd2, 12, 34], [0xd3, 12, 35],
  [0xd4, 12, 36], [0xd5, 12, 37], [0xd6, 12, 38], [0xd7, 12, 39], [0x6c, 12, 40], [0x6d, 12, 41],
  [0xda, 12, 42], [0xdb, 12, 43], [0x54, 12, 44], [0x55, 12, 45], [0x56, 12, 46], [0x57, 12, 47],
  [0x64, 12, 48], [0x65, 12, 49], [0x52, 12, 50], [0x53, 12, 51], [0x24, 12, 52], [0x37, 12, 53],
  [0x38, 12, 54], [0x27, 12, 55], [0x28, 12, 56], [0x58, 12, 57], [0x59, 12, 58], [0x2b, 12, 59],
  [0x2c, 12, 60], [0x5a, 12, 61], [0x66, 12, 62], [0x67, 12, 63],
];
const CCITT_BLACK_MAKEUP: Array<[number, number, number]> = [
  [0x0f, 10, 64], [0xc8, 12, 128], [0xc9, 12, 192], [0x5b, 12, 256], [0x33, 12, 320],
  [0x34, 12, 384], [0x35, 12, 448], [0x6c, 13, 512], [0x6d, 13, 576], [0x4a, 13, 640],
  [0x4b, 13, 704], [0x4c, 13, 768], [0x4d, 13, 832], [0x72, 13, 896], [0x73, 13, 960],
  [0x74, 13, 1024], [0x75, 13, 1088], [0x76, 13, 1152], [0x77, 13, 1216], [0x52, 13, 1280],
  [0x53, 13, 1344], [0x54, 13, 1408], [0x55, 13, 1472], [0x5a, 13, 1536], [0x5b, 13, 1600],
  [0x64, 13, 1664], [0x65, 13, 1728],
];
const CCITT_EXT_MAKEUP: Array<[number, number, number]> = [
  [0x08, 11, 1792], [0x0c, 11, 1856], [0x0d, 11, 1920], [0x12, 12, 1984],
  [0x13, 12, 2048], [0x14, 12, 2112], [0x15, 12, 2176], [0x16, 12, 2240],
  [0x17, 12, 2304], [0x1c, 12, 2368], [0x1d, 12, 2432], [0x1e, 12, 2496],
  [0x1f, 12, 2560],
];

type HuffTree = { zero?: HuffTree | number; one?: HuffTree | number };
function buildHuffTree(entries: Array<[number, number, number]>): HuffTree {
  const root: HuffTree = {};
  for (const [code, bits, val] of entries) {
    let cur = root;
    for (let b = bits - 1; b >= 0; b--) {
      const bit = (code >>> b) & 1;
      const key = bit ? "one" : "zero";
      if (b === 0) {
        cur[key] = val;
      } else {
        if (!cur[key] || typeof cur[key] === "number") cur[key] = {};
        cur = cur[key] as HuffTree;
      }
    }
  }
  return root;
}
const WHITE_TREE = buildHuffTree([
  ...CCITT_WHITE_TERM,
  ...CCITT_WHITE_MAKEUP.map(([c, b, v]) => [c, b, -v - 1] as [number, number, number]),
  ...CCITT_EXT_MAKEUP.map(([c, b, v]) => [c, b, -v - 1] as [number, number, number]),
]);
const BLACK_TREE = buildHuffTree([
  ...CCITT_BLACK_TERM,
  ...CCITT_BLACK_MAKEUP.map(([c, b, v]) => [c, b, -v - 1] as [number, number, number]),
  ...CCITT_EXT_MAKEUP.map(([c, b, v]) => [c, b, -v - 1] as [number, number, number]),
]);
// 2D Mode values: 0=Pass, 1=Horiz, 2..8=V0,VR1,VR2,VR3,VL1,VL2,VL3 (offset 2 -> -3..3 via table)
const MODE_TREE = buildHuffTree([
  [0x01, 1, 100],   // V0
  [0x03, 3, 101],   // VR1
  [0x03, 6, 102],   // VR2
  [0x03, 7, 103],   // VR3
  [0x02, 3, 99],    // VL1
  [0x02, 6, 98],    // VL2
  [0x02, 7, 97],    // VL3
  [0x01, 3, 2],     // Horizontal
  [0x01, 4, 1],     // Pass
]);

function decompressCcitt(
  src: Uint8Array,
  width: number,
  rows: number,
  compression: number,
): Uint8Array {
  const rowBytes = Math.ceil(width / 8);
  const out = new Uint8Array(rowBytes * rows);
  let bitPos = 0;
  const totalBits = src.length * 8;

  const nextBit = (): number => {
    if (bitPos >= totalBits) return -1;
    const byte = src[bitPos >>> 3]!;
    const shift = 7 - (bitPos & 7);
    bitPos++;
    return (byte >>> shift) & 1;
  };
  const decodeTree = (tree: HuffTree): number => {
    let cur: HuffTree | number | undefined = tree;
    while (cur && typeof cur !== "number") {
      const bit = nextBit();
      if (bit < 0) return Number.NaN;
      cur = bit ? cur.one : cur.zero;
    }
    return typeof cur === "number" ? cur : Number.NaN;
  };
  const readRun = (isBlack: boolean): number => {
    const tree = isBlack ? BLACK_TREE : WHITE_TREE;
    let total = 0;
    while (true) {
      const v = decodeTree(tree);
      if (Number.isNaN(v)) return total;
      if (v < 0) {
        total += -v - 1;
      } else {
        return total + v;
      }
    }
  };

  let refLine = new Uint8Array(width);
  const curLine = new Uint8Array(width);
  const findChanging = (line: Uint8Array, start: number, color: number): number => {
    let x = start;
    if (x < 0) {
      if (color === 0) return 0;
      x = 0;
    }
    while (x < width && line[x] === line[start < 0 ? 0 : start]) {
      x++;
    }
    while (x < width && line[x] !== color) {
      x++;
    }
    return x;
  };

  for (let y = 0; y < rows; y++) {
    curLine.fill(0);
    if (compression === 2 || compression === 3) {
      if (compression === 3) {
        // Skip optional EOL 000000000001
        let zeros = 0;
        const saved = bitPos;
        while (bitPos < totalBits) {
          const b = nextBit();
          if (b === 0) zeros++;
          else if (b === 1 && zeros >= 11) break;
          else { bitPos = saved; break; }
        }
      } else if (y > 0) {
        bitPos = (bitPos + 7) & ~7;
      }
      let x = 0;
      let color = 0;
      while (x < width && bitPos < totalBits) {
        const len = readRun(color === 1);
        const end = Math.min(width, x + len);
        if (color === 1) curLine.fill(1, x, end);
        x = end;
        color ^= 1;
      }
    } else {
      // Group 4 2D
      let a0 = -1;
      let color = 0;
      while ((a0 < 0 ? 0 : a0) < width && bitPos < totalBits) {
        const mode = decodeTree(MODE_TREE);
        if (Number.isNaN(mode)) break;
        const startPos = a0 < 0 ? 0 : a0;
        const findB1 = () => {
          let i = startPos;
          if (a0 < 0 && refLine[0] === 1) return 0;
          if (a0 >= 0) {
            const firstDifferent = refLine[a0] !== color ? i : findChanging(refLine, a0, color ^ 1);
            i = firstDifferent;
          } else {
            i = 0;
          }
          while (i < width) {
            if (refLine[i] !== color && (i === 0 || refLine[i - 1] === color)) return i;
            i++;
          }
          return width;
        };
        if (mode === 1) {
          const b1 = findB1();
          let b2 = b1;
          while (b2 < width && refLine[b2] === refLine[b1]) b2++;
          if (color === 1) curLine.fill(1, startPos, Math.min(width, b2));
          a0 = b2;
        } else if (mode === 2) {
          const len1 = readRun(color === 1);
          const end1 = Math.min(width, startPos + len1);
          if (color === 1) curLine.fill(1, startPos, end1);
          const len2 = readRun((color ^ 1) === 1);
          const end2 = Math.min(width, end1 + len2);
          if ((color ^ 1) === 1) curLine.fill(1, end1, end2);
          a0 = end2;
        } else {
          const b1 = findB1();
          const a1 = Math.max(startPos, Math.min(width, b1 + (mode - 100)));
          if (color === 1) curLine.fill(1, startPos, a1);
          a0 = a1;
          color ^= 1;
        }
      }
    }

    const rowOutOffset = y * rowBytes;
    for (let x = 0; x < width; x++) {
      if (curLine[x]) {
        out[rowOutOffset + (x >>> 3)]! |= 1 << (7 - (x & 7));
      }
    }
    refLine = Uint8Array.from(curLine);
  }
  return out;
}

async function decodeJpegStrip(
  src: Uint8Array,
  jpegTables: Uint8Array | undefined,
): Promise<Uint8Array> {
  if (typeof createImageBitmap === "undefined") {
    throw new Error("当前环境不支持解码 JPEG 压缩 TIFF。");
  }
  let jpegBytes = src;
  if (jpegTables && jpegTables.length > 2) {
    // Merge JPEGTables (strip trailing EOI FF D9) with strip (strip leading SOI FF D8)
    const tableEnd =
      jpegTables[jpegTables.length - 2] === 0xff && jpegTables[jpegTables.length - 1] === 0xd9
        ? jpegTables.length - 2
        : jpegTables.length;
    const stripStart = src.length >= 2 && src[0] === 0xff && src[1] === 0xd8 ? 2 : 0;
    const merged = new Uint8Array(tableEnd + (src.length - stripStart));
    merged.set(jpegTables.subarray(0, tableEnd), 0);
    merged.set(src.subarray(stripStart), tableEnd);
    jpegBytes = merged;
  }
  const bmp = await createImageBitmap(new Blob([jpegBytes.slice().buffer], { type: "image/jpeg" }));
  try {
    const canvas =
      typeof OffscreenCanvas !== "undefined"
        ? new OffscreenCanvas(bmp.width, bmp.height)
        : Object.assign(document.createElement("canvas"), { width: bmp.width, height: bmp.height });
    const ctx = canvas.getContext("2d") as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
    if (!ctx) throw new Error("无法获取画布上下文。");
    ctx.drawImage(bmp, 0, 0);
    const imgData = ctx.getImageData(0, 0, bmp.width, bmp.height);
    return new Uint8Array(imgData.data.buffer);
  } finally {
    bmp.close();
  }
}

function applyHorizontalPredictor(
  raw: Uint8Array,
  width: number,
  rows: number,
  samples: number,
  bps: number,
): void {
  if (bps === 8) {
    const stride = width * samples;
    for (let y = 0; y < rows; y++) {
      const rowOffset = y * stride;
      for (let i = samples; i < stride && rowOffset + i < raw.length; i++) {
        raw[rowOffset + i] = (raw[rowOffset + i]! + raw[rowOffset + i - samples]!) & 0xff;
      }
    }
  }
}

async function decodeBlock(
  bytes: Uint8Array,
  offset: number,
  byteCount: number,
  blockWidth: number,
  blockRows: number,
  page: TiffPageDir,
): Promise<Uint8Array> {
  const safeCount = byteCount > 0 ? Math.min(byteCount, bytes.length - offset) : bytes.length - offset;
  const slice = bytes.subarray(offset, offset + Math.max(0, safeCount));
  const bps0 = page.bitsPerSample[0] ?? 8;
  const activeSamples = page.planarConfig === 2 ? 1 : page.samplesPerPixel;
  const rowBits = blockWidth * activeSamples * bps0;
  const expected = Math.ceil(rowBits / 8) * blockRows;

  let decoded: Uint8Array;
  switch (page.compression) {
    case 1:
      decoded = slice.subarray(0, expected);
      break;
    case 32773:
      decoded = decompressPackBits(slice, expected);
      break;
    case 5:
      decoded = decompressLzw(slice, expected);
      break;
    case 8:
    case 32946:
      decoded = await decompressDeflate(slice, expected);
      break;
    case 2:
    case 3:
    case 4:
      decoded = decompressCcitt(slice, blockWidth, blockRows, page.compression);
      break;
    case 7:
      decoded = await decodeJpegStrip(slice, page.jpegTables);
      break;
    default:
      throw new Error(`暂不支持此 TIFF 压缩方式（Compression=${page.compression}）。`);
  }

  if (page.predictor === 2 && page.compression !== 7) {
    applyHorizontalPredictor(decoded, blockWidth, blockRows, activeSamples, bps0);
  }
  return decoded;
}

function readSample(
  raw: Uint8Array,
  bitOffset: number,
  bps: number,
  littleEndian: boolean,
): number {
  const byteIndex = bitOffset >>> 3;
  if (byteIndex >= raw.length) return 0;
  if (bps === 8) return raw[byteIndex]!;
  if (bps === 16) {
    if (byteIndex + 1 >= raw.length) return raw[byteIndex]!;
    const v = littleEndian
      ? raw[byteIndex]! | (raw[byteIndex + 1]! << 8)
      : (raw[byteIndex]! << 8) | raw[byteIndex + 1]!;
    return v >>> 8;
  }
  if (bps === 1) {
    return (raw[byteIndex]! >>> (7 - (bitOffset & 7))) & 1 ? 255 : 0;
  }
  if (bps === 4) {
    const nib = (bitOffset & 7) === 0 ? raw[byteIndex]! >>> 4 : raw[byteIndex]! & 0x0f;
    return nib * 17;
  }
  return raw[byteIndex]!;
}

function writeRgbaBlock(
  rgba: Uint8ClampedArray,
  blockBytes: Uint8Array,
  destX: number,
  destY: number,
  blockW: number,
  blockH: number,
  page: TiffPageDir,
  littleEndian: boolean,
  planeIndex = -1,
): void {
  const { width, height, bitsPerSample, samplesPerPixel, photometric, colorMap } = page;
  const bps0 = bitsPerSample[0] ?? 8;
  const activeW = Math.min(blockW, width - destX);
  const activeH = Math.min(blockH, height - destY);
  if (activeW <= 0 || activeH <= 0) return;

  if (page.compression === 7 && blockBytes.length >= activeW * activeH * 4) {
    for (let y = 0; y < activeH; y++) {
      for (let x = 0; x < activeW; x++) {
        const srcPos = (y * blockW + x) * 4;
        const dstPos = ((destY + y) * width + (destX + x)) * 4;
        rgba[dstPos] = blockBytes[srcPos]!;
        rgba[dstPos + 1] = blockBytes[srcPos + 1]!;
        rgba[dstPos + 2] = blockBytes[srcPos + 2]!;
        rgba[dstPos + 3] = blockBytes[srcPos + 3]!;
      }
    }
    return;
  }

  const samples = planeIndex >= 0 ? 1 : samplesPerPixel;
  const rowBits = Math.ceil((blockW * samples * bps0) / 8) * 8;
  const cmapSpan = 1 << bps0;

  for (let y = 0; y < activeH; y++) {
    const rowStartBit = y * rowBits;
    for (let x = 0; x < activeW; x++) {
      const dstPos = ((destY + y) * width + (destX + x)) * 4;
      const baseBit = rowStartBit + x * samples * bps0;

      if (planeIndex >= 0) {
        const v = readSample(blockBytes, baseBit, bps0, littleEndian);
        if (planeIndex < 3) rgba[dstPos + planeIndex] = v;
        else if (planeIndex === 3) rgba[dstPos + 3] = v;
        continue;
      }

      if (photometric === 2 && samples >= 3) {
        rgba[dstPos] = readSample(blockBytes, baseBit, bitsPerSample[0] ?? bps0, littleEndian);
        rgba[dstPos + 1] = readSample(blockBytes, baseBit + bps0, bitsPerSample[1] ?? bps0, littleEndian);
        rgba[dstPos + 2] = readSample(blockBytes, baseBit + bps0 * 2, bitsPerSample[2] ?? bps0, littleEndian);
        rgba[dstPos + 3] =
          samples >= 4
            ? readSample(blockBytes, baseBit + bps0 * 3, bitsPerSample[3] ?? bps0, littleEndian)
            : 255;
      } else if (photometric === 5 && samples >= 4) {
        const c = readSample(blockBytes, baseBit, bps0, littleEndian);
        const m = readSample(blockBytes, baseBit + bps0, bps0, littleEndian);
        const yy = readSample(blockBytes, baseBit + bps0 * 2, bps0, littleEndian);
        const k = readSample(blockBytes, baseBit + bps0 * 3, bps0, littleEndian);
        rgba[dstPos] = Math.round(((255 - c) * (255 - k)) / 255);
        rgba[dstPos + 1] = Math.round(((255 - m) * (255 - k)) / 255);
        rgba[dstPos + 2] = Math.round(((255 - yy) * (255 - k)) / 255);
        rgba[dstPos + 3] = 255;
      } else if (photometric === 3 && colorMap && colorMap.length >= cmapSpan * 3) {
        const byteIdx = baseBit >>> 3;
        const idx =
          bps0 === 8
            ? (blockBytes[byteIdx] ?? 0)
            : bps0 === 4
              ? (bitVal4(blockBytes[byteIdx] ?? 0, baseBit))
              : (blockBytes[byteIdx] ?? 0) % cmapSpan;
        rgba[dstPos] = (colorMap[idx] ?? 0) >>> 8;
        rgba[dstPos + 1] = (colorMap[cmapSpan + idx] ?? 0) >>> 8;
        rgba[dstPos + 2] = (colorMap[cmapSpan * 2 + idx] ?? 0) >>> 8;
        rgba[dstPos + 3] = 255;
      } else {
        const rawVal = readSample(blockBytes, baseBit, bps0, littleEndian);
        const lum = photometric === 0 ? 255 - rawVal : rawVal;
        rgba[dstPos] = lum;
        rgba[dstPos + 1] = lum;
        rgba[dstPos + 2] = lum;
        rgba[dstPos + 3] =
          samples >= 2
            ? readSample(blockBytes, baseBit + bps0, bitsPerSample[1] ?? bps0, littleEndian)
            : 255;
      }
    }
  }
}

function bitVal4(byte: number, bitOffset: number): number {
  return (bitOffset & 7) === 0 ? byte >>> 4 : byte & 0x0f;
}

export async function decodeTiffPage(
  doc: TiffDocument,
  pageIndex: number,
): Promise<DecodedTiffPage> {
  const page = doc.pages[pageIndex];
  if (!page) {
    throw new Error(`无效的 TIFF 页码：${pageIndex + 1}。`);
  }
  const totalPixels = page.width * page.height;
  if (!Number.isSafeInteger(totalPixels) || totalPixels <= 0 || totalPixels > MAX_TIFF_PIXELS) {
    throw new Error("TIFF 页面像素尺寸超出 6400 万像素预算。");
  }

  const rgba = new Uint8ClampedArray(totalPixels * 4);
  for (let i = 3; i < rgba.length; i += 4) rgba[i] = 255;

  if (page.tileOffsets.length && page.tileWidth > 0 && page.tileLength > 0) {
    const tilesAcross = Math.ceil(page.width / page.tileWidth);
    const tilesDown = Math.ceil(page.height / page.tileLength);
    const tilesPerPlane = tilesAcross * tilesDown;
    for (let i = 0; i < page.tileOffsets.length; i++) {
      const planeIndex = page.planarConfig === 2 ? Math.floor(i / tilesPerPlane) : -1;
      const tileInPlane = page.planarConfig === 2 ? i % tilesPerPlane : i;
      const tx = (tileInPlane % tilesAcross) * page.tileWidth;
      const ty = Math.floor(tileInPlane / tilesAcross) * page.tileLength;
      if (ty >= page.height || tx >= page.width) continue;
      const block = await decodeBlock(
        doc.bytes,
        page.tileOffsets[i]!,
        page.tileByteCounts[i] ?? 0,
        page.tileWidth,
        page.tileLength,
        page,
      );
      writeRgbaBlock(rgba, block, tx, ty, page.tileWidth, page.tileLength, page, doc.littleEndian, planeIndex);
    }
    return { width: page.width, height: page.height, rgba };
  }

  const stripsPerPlane = Math.ceil(page.height / Math.max(1, page.rowsPerStrip));
  for (let i = 0; i < page.stripOffsets.length; i++) {
    const planeIndex = page.planarConfig === 2 ? Math.floor(i / stripsPerPlane) : -1;
    const stripInPlane = page.planarConfig === 2 ? i % stripsPerPlane : i;
    const yStart = stripInPlane * page.rowsPerStrip;
    if (yStart >= page.height) continue;
    const rowsInStrip = Math.min(page.rowsPerStrip, page.height - yStart);
    const block = await decodeBlock(
      doc.bytes,
      page.stripOffsets[i]!,
      page.stripByteCounts[i] ?? 0,
      page.width,
      rowsInStrip,
      page,
    );
    writeRgbaBlock(rgba, block, 0, yStart, page.width, rowsInStrip, page, doc.littleEndian, planeIndex);
  }

  return { width: page.width, height: page.height, rgba };
}
