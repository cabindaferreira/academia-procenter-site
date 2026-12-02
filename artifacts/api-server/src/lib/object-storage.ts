import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { Transform, type Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

// Self-hosted replacement for Replit Object Storage: objects live on a local
// volume (MEDIA_DIR) and uploads go through a signed PUT to this API.

export const MAX_IMAGE_BYTES = 15 * 1024 * 1024;
export const MAX_VIDEO_BYTES = 200 * 1024 * 1024;
// Maior limite aceite por qualquer tipo (o limite por tipo é aplicado na rota).
export const MAX_OBJECT_BYTES = MAX_VIDEO_BYTES;
const UPLOAD_TTL_MS = 15 * 60 * 1000;
const OBJECT_PATH_RE = /^\/objects\/uploads\/([0-9a-f-]{36})$/i;

type ObjectMetadata = {
  size: number;
  contentType: string;
  metadata: Record<string, string>;
};

function mediaDir(): string {
  const dir = process.env.MEDIA_DIR?.trim();
  if (!dir) throw new Error("Object Storage is not configured.");
  return dir;
}

function signingSecret(): string {
  const secret = process.env.UPLOAD_SIGNING_SECRET?.trim();
  if (!secret) throw new Error("Object Storage is not configured.");
  return secret;
}

function objectId(objectPath: string): string {
  const match = OBJECT_PATH_RE.exec(objectPath);
  if (!match) throw new Error("Invalid Academy media object path.");
  return match[1]!.toLowerCase();
}

export class AcademyObjectFile {
  private readonly dataPath: string;
  private readonly metaPath: string;

  constructor(readonly id: string) {
    this.dataPath = path.join(mediaDir(), id);
    this.metaPath = `${this.dataPath}.json`;
  }

  async exists(): Promise<[boolean]> {
    try {
      await stat(this.dataPath);
      await stat(this.metaPath);
      return [true];
    } catch {
      return [false];
    }
  }

  async getMetadata(): Promise<[ObjectMetadata]> {
    return [JSON.parse(await readFile(this.metaPath, "utf8")) as ObjectMetadata];
  }

  async setMetadata(update: { metadata: Record<string, string> }): Promise<void> {
    const [current] = await this.getMetadata();
    await writeMeta(this.metaPath, { ...current, metadata: { ...current.metadata, ...update.metadata } });
  }

  createReadStream(opts?: { start?: number; end?: number }): Readable {
    return createReadStream(this.dataPath, opts);
  }
}

async function writeMeta(metaPath: string, meta: ObjectMetadata): Promise<void> {
  const tmp = `${metaPath}.${randomUUID()}.tmp`;
  await writeFile(tmp, JSON.stringify(meta));
  await rename(tmp, metaPath);
}

export function createObjectPath(): string {
  mediaDir();
  return `/objects/uploads/${randomUUID()}`;
}

function uploadSignature(id: string, expires: number): string {
  return createHmac("sha256", signingSecret()).update(`${id}:${expires}`).digest("hex");
}

export async function getAcademyObjectFile(objectPath: string): Promise<AcademyObjectFile | null> {
  const file = new AcademyObjectFile(objectId(objectPath));
  const [exists] = await file.exists();
  return exists ? file : null;
}

export async function createUploadUrl(objectPath: string): Promise<string> {
  const id = objectId(objectPath);
  const expires = Date.now() + UPLOAD_TTL_MS;
  return `/api/storage/uploads/${id}?expires=${expires}&sig=${uploadSignature(id, expires)}`;
}

export function verifyUploadSignature(id: string, expires: string, sig: string): boolean {
  if (!/^[0-9a-f-]{36}$/i.test(id) || !/^\d+$/.test(expires) || !/^[0-9a-f]{64}$/.test(sig)) return false;
  if (Number(expires) < Date.now()) return false;
  const expected = Buffer.from(uploadSignature(id.toLowerCase(), Number(expires)), "hex");
  return timingSafeEqual(expected, Buffer.from(sig, "hex"));
}

export class ObjectTooLargeError extends Error {}

export async function storeUploadedObject(
  id: string,
  contentType: string,
  body: Readable,
  maxBytes: number = MAX_OBJECT_BYTES,
): Promise<void> {
  const dir = mediaDir();
  await mkdir(dir, { recursive: true });
  const dataPath = path.join(dir, id.toLowerCase());
  const tmp = `${dataPath}.${randomUUID()}.tmp`;
  let size = 0;
  const limiter = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      size += chunk.length;
      if (size > maxBytes) callback(new ObjectTooLargeError("Object too large."));
      else callback(null, chunk);
    },
  });
  try {
    await pipeline(body, limiter, createWriteStream(tmp));
    await rename(tmp, dataPath);
  } catch (error) {
    await rm(tmp, { force: true });
    throw error;
  }
  await writeMeta(`${dataPath}.json`, { size, contentType, metadata: {} });
}

export async function setAcademyObjectVisibility(
  file: AcademyObjectFile,
  visibility: "public" | "private",
  owner: string,
): Promise<void> {
  await file.setMetadata({
    metadata: { academyAcl: JSON.stringify({ visibility, owner }) },
  });
}

export async function isAcademyObjectPublic(file: AcademyObjectFile): Promise<boolean> {
  const [metadata] = await file.getMetadata();
  const policy = metadata.metadata?.academyAcl;
  if (typeof policy !== "string") return false;
  try {
    const parsed = JSON.parse(policy) as { visibility?: unknown };
    return parsed.visibility === "public";
  } catch {
    return false;
  }
}
