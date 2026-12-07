import { writeFile } from "node:fs/promises";
import { deflateSync } from "node:zlib";
import { decodePng } from "./png.ts";

const SIGNATURE = Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);
const RGBA = 4;
const COLOUR_TYPE_RGBA = 6;
const BIT_DEPTH = 8;
const GAP = 16;
const BACKDROP = 128;

export type Image = {
  readonly width: number;
  readonly height: number;
  readonly rgba: Uint8Array;
};

export type Region = {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
};

export type Difference = {
  readonly differing: number;
  readonly compared: number;
  readonly share: number;
  readonly sameSize: boolean;
  readonly bounds: Region | null;
};

export async function readImage(path: string): Promise<Image> {
  const { width, height, pixelBytes, pixels } = await decodePng(path);
  if (pixelBytes === RGBA) {
    return { width, height, rgba: pixels };
  }
  const rgba = new Uint8Array(width * height * RGBA);
  for (let index = 0; index < width * height; index += 1) {
    rgba.set(pixels.subarray(index * pixelBytes, index * pixelBytes + 3), index * RGBA);
    rgba[index * RGBA + 3] = 255;
  }
  return { width, height, rgba };
}

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) {
    c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  return c >>> 0;
});

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (const byte of bytes) {
    c = (CRC_TABLE[(c ^ byte) & 0xff] ?? 0) ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, body: Uint8Array): Buffer {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(body.length, 0);
  head.write(type, 4, "latin1");
  const tail = Buffer.alloc(4);
  tail.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), body])), 0);
  return Buffer.concat([head, body, tail]);
}

export function encodePng(image: Image): Buffer {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(image.width, 0);
  header.writeUInt32BE(image.height, 4);
  header.writeUInt8(BIT_DEPTH, 8);
  header.writeUInt8(COLOUR_TYPE_RGBA, 9);
  const rowBytes = image.width * RGBA;
  const raw = Buffer.alloc((rowBytes + 1) * image.height);
  for (let row = 0; row < image.height; row += 1) {
    raw.set(image.rgba.subarray(row * rowBytes, (row + 1) * rowBytes), row * (rowBytes + 1) + 1);
  }
  return Buffer.concat([
    SIGNATURE,
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", new Uint8Array()),
  ]);
}

export async function writeImage(path: string, image: Image): Promise<void> {
  await writeFile(path, encodePng(image));
}

export function crop(image: Image, region: Region): Image {
  const left = Math.max(0, Math.round(region.x));
  const top = Math.max(0, Math.round(region.y));
  const right = Math.min(image.width, Math.round(region.x + region.width));
  const bottom = Math.min(image.height, Math.round(region.y + region.height));
  const width = Math.max(0, right - left);
  const height = Math.max(0, bottom - top);
  const rgba = new Uint8Array(width * height * RGBA);
  for (let row = 0; row < height; row += 1) {
    const from = ((top + row) * image.width + left) * RGBA;
    rgba.set(image.rgba.subarray(from, from + width * RGBA), row * width * RGBA);
  }
  return { width, height, rgba };
}

export function compare(recorded: Image, current: Image): Difference {
  const width = Math.max(recorded.width, current.width);
  const height = Math.max(recorded.height, current.height);
  let differing = 0;
  let bounds = { left: width, top: height, right: -1, bottom: -1 };
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const inBoth =
        x < recorded.width && y < recorded.height && x < current.width && y < current.height;
      let same = inBoth;
      if (inBoth) {
        const a = (y * recorded.width + x) * RGBA;
        const b = (y * current.width + x) * RGBA;
        for (let channel = 0; channel < RGBA && same; channel += 1) {
          same = recorded.rgba[a + channel] === current.rgba[b + channel];
        }
      }
      if (!same) {
        differing += 1;
        bounds = {
          left: Math.min(bounds.left, x),
          top: Math.min(bounds.top, y),
          right: Math.max(bounds.right, x),
          bottom: Math.max(bounds.bottom, y),
        };
      }
    }
  }
  const compared = width * height;
  return {
    differing,
    compared,
    share: compared === 0 ? 0 : differing / compared,
    sameSize: recorded.width === current.width && recorded.height === current.height,
    bounds:
      bounds.right < 0
        ? null
        : {
            x: bounds.left,
            y: bounds.top,
            width: bounds.right - bounds.left + 1,
            height: bounds.bottom - bounds.top + 1,
          },
  };
}

function scaled(image: Image, factor: number): Image {
  if (factor >= 1) {
    return image;
  }
  const width = Math.max(1, Math.floor(image.width * factor));
  const height = Math.max(1, Math.floor(image.height * factor));
  const rgba = new Uint8Array(width * height * RGBA);
  for (let y = 0; y < height; y += 1) {
    const top = Math.floor(y / factor);
    const bottom = Math.min(image.height, Math.max(top + 1, Math.floor((y + 1) / factor)));
    for (let x = 0; x < width; x += 1) {
      const left = Math.floor(x / factor);
      const right = Math.min(image.width, Math.max(left + 1, Math.floor((x + 1) / factor)));
      const sums = [0, 0, 0, 0];
      for (let sy = top; sy < bottom; sy += 1) {
        for (let sx = left; sx < right; sx += 1) {
          const at = (sy * image.width + sx) * RGBA;
          for (let channel = 0; channel < RGBA; channel += 1) {
            sums[channel] = (sums[channel] ?? 0) + (image.rgba[at + channel] ?? 0);
          }
        }
      }
      const count = (bottom - top) * (right - left);
      sums.forEach((sum, channel) => {
        rgba[(y * width + x) * RGBA + channel] = Math.round(sum / count);
      });
    }
  }
  return { width, height, rgba };
}

export function sideBySide(left: Image, right: Image, maxWidth: number): Image {
  const width = left.width + GAP + right.width;
  const height = Math.max(left.height, right.height);
  const rgba = new Uint8Array(width * height * RGBA).fill(BACKDROP);
  for (let y = 0; y < height; y += 1) {
    if (y < left.height) {
      rgba.set(
        left.rgba.subarray(y * left.width * RGBA, (y + 1) * left.width * RGBA),
        y * width * RGBA,
      );
    }
    if (y < right.height) {
      rgba.set(
        right.rgba.subarray(y * right.width * RGBA, (y + 1) * right.width * RGBA),
        (y * width + left.width + GAP) * RGBA,
      );
    }
  }
  return scaled({ width, height, rgba }, maxWidth / width);
}
