import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { promisify } from "node:util";
import pixelmatch from "pixelmatch";
import { PNG } from "pngjs";
import { resolveSerials, screencap } from "./adb.js";

const exec = promisify(execFile);

export type Platform = "android" | "ios";

export async function capture(
  platform: Platform,
  opts: { serial?: string; udid?: string } = {},
): Promise<Buffer> {
  if (platform === "android") {
    const serials = await resolveSerials(opts.serial);
    if (serials.length > 1) throw new Error(`Several Android devices are ready (${serials.join(", ")}); pass --serial.`);
    return screencap({ serial: serials[0] });
  }
  // xcrun simctl writes to a path; "-" means stdout.
  try {
    const { stdout } = await exec(
      "xcrun",
      ["simctl", "io", opts.udid ?? "booted", "screenshot", "--type=png", "-"],
      {
        encoding: "buffer",
        maxBuffer: 64 * 1024 * 1024,
      },
    );
    return stdout;
  } catch (e: any) {
    if (e.code === "ENOENT")
      throw new Error("xcrun not found: iOS capture needs macOS with Xcode.");
    throw new Error(
      `simctl screenshot failed: ${(e.stderr || e.message).toString().trim()}`,
    );
  }
}

/** Bilinear resize to a target width, keeping aspect ratio. */
export function resizeToWidth(src: PNG, width: number): PNG {
  if (src.width === width) return src;
  const scale = src.width / width;
  const height = Math.round(src.height / scale);
  const out = new PNG({ width, height });
  for (let y = 0; y < height; y++) {
    const sy = Math.min(src.height - 1, (y + 0.5) * scale - 0.5);
    const y0 = Math.max(0, Math.floor(sy));
    const y1 = Math.min(src.height - 1, y0 + 1);
    const fy = sy - y0;
    for (let x = 0; x < width; x++) {
      const sx = Math.min(src.width - 1, (x + 0.5) * scale - 0.5);
      const x0 = Math.max(0, Math.floor(sx));
      const x1 = Math.min(src.width - 1, x0 + 1);
      const fx = sx - x0;
      for (let c = 0; c < 4; c++) {
        const p = (yy: number, xx: number) =>
          src.data[(yy * src.width + xx) * 4 + c]!;
        const top = p(y0, x0) * (1 - fx) + p(y0, x1) * fx;
        const bot = p(y1, x0) * (1 - fx) + p(y1, x1) * fx;
        out.data[(y * width + x) * 4 + c] = Math.round(
          top * (1 - fy) + bot * fy,
        );
      }
    }
  }
  return out;
}

function padTo(src: PNG, height: number): PNG {
  if (src.height === height) return src;
  const out = new PNG({ width: src.width, height });
  out.data.fill(0);
  src.data.copy(out.data, 0, 0, src.data.length);
  return out;
}

export type DiffRegion = {
  fromY: number;
  toY: number;
  fromPct: number;
  toPct: number;
  changedPct: number;
};

export type CompareResult = {
  width: number;
  height: number;
  /** Original sizes before normalising to the same width. */
  sizes: { a: [number, number]; b: [number, number] };
  changedPixels: number;
  changedPct: number;
  /** Horizontal bands where the images differ, top to bottom. */
  regions: DiffRegion[];
  /** a | b | diff side by side. */
  sideBySide: Buffer;
};

/** Group changed rows into bands; tiny gaps are merged so one bar is one region. */
export function diffRegions(
  rowCounts: number[],
  width: number,
  maxRegions = 8,
): DiffRegion[] {
  const height = rowCounts.length;
  const gap = Math.max(2, Math.round(height * 0.01));
  const bands: { from: number; to: number; changed: number }[] = [];
  for (let y = 0; y < height; y++) {
    if (!rowCounts[y]) continue;
    const last = bands[bands.length - 1];
    if (last && y - last.to <= gap) {
      last.to = y;
      last.changed += rowCounts[y]!;
    } else bands.push({ from: y, to: y, changed: rowCounts[y]! });
  }
  return bands
    .sort((a, b) => b.changed - a.changed)
    .slice(0, maxRegions)
    .sort((a, b) => a.from - b.from)
    .map((b) => ({
      fromY: b.from,
      toY: b.to,
      fromPct: Math.round((b.from / height) * 1000) / 10,
      toPct: Math.round(((b.to + 1) / height) * 1000) / 10,
      changedPct:
        Math.round((b.changed / ((b.to - b.from + 1) * width)) * 1000) / 10,
    }));
}

export function compare(
  aBuf: Buffer,
  bBuf: Buffer,
  opts: { width?: number; threshold?: number } = {},
): CompareResult {
  const a0 = PNG.sync.read(aBuf);
  const b0 = PNG.sync.read(bBuf);
  // Different devices have different pixel densities: compare at a common width.
  const width = opts.width ?? Math.min(a0.width, b0.width, 540);
  let a = resizeToWidth(a0, width);
  let b = resizeToWidth(b0, width);
  const height = Math.max(a.height, b.height);
  a = padTo(a, height);
  b = padTo(b, height);
  const diff = new PNG({ width, height });
  const changedPixels = pixelmatch(a.data, b.data, diff.data, width, height, {
    threshold: opts.threshold ?? 0.1,
    includeAA: false,
  });

  const rowCounts = new Array<number>(height).fill(0);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      // pixelmatch paints differences red (255,0,0).
      if (
        diff.data[i] === 255 &&
        diff.data[i + 1] === 0 &&
        diff.data[i + 2] === 0
      )
        rowCounts[y]!++;
    }
  }

  const gutter = 8;
  const sbs = new PNG({ width: width * 3 + gutter * 2, height });
  sbs.data.fill(255);
  for (const [img, col] of [
    [a, 0],
    [b, 1],
    [diff, 2],
  ] as const) {
    PNG.bitblt(img, sbs, 0, 0, width, height, col * (width + gutter), 0);
  }

  return {
    width,
    height,
    sizes: { a: [a0.width, a0.height], b: [b0.width, b0.height] },
    changedPixels,
    changedPct: Math.round((changedPixels / (width * height)) * 10000) / 100,
    regions: diffRegions(rowCounts, width),
    sideBySide: PNG.sync.write(sbs),
  };
}

export async function compareFiles(
  a: string,
  b: string,
  opts?: { width?: number; threshold?: number },
) {
  return compare(await readFile(a), await readFile(b), opts);
}
