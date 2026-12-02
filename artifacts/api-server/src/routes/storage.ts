import { and, eq, isNull } from "drizzle-orm";
import { Router, type IRouter } from "express";
import { RequestAdminMediaUploadUrlBody, RequestAdminMediaUploadUrlResponse } from "@workspace/api-zod";
import { academyMediaTable, db } from "@workspace/db";
import { getAcademyAdmin } from "../lib/admin-auth";
import {
  createObjectPath,
  createUploadUrl,
  getAcademyObjectFile,
  isAcademyObjectPublic,
  MAX_IMAGE_BYTES,
  MAX_VIDEO_BYTES,
  ObjectTooLargeError,
  storeUploadedObject,
  verifyUploadSignature,
} from "../lib/object-storage";

const IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "image/avif"]);
const VIDEO_TYPES = new Set(["video/mp4", "video/webm", "video/quicktime"]);
const UPLOAD_TYPES = new Set([...IMAGE_TYPES, ...VIDEO_TYPES]);
const TYPE_HINT = "Envie uma imagem (JPEG, PNG, WebP, AVIF até 15 MB) ou um vídeo (MP4, WebM, MOV até 200 MB).";

function maxBytesFor(contentType: string): number {
  return VIDEO_TYPES.has(contentType) ? MAX_VIDEO_BYTES : MAX_IMAGE_BYTES;
}

const router: IRouter = Router();

router.post("/storage/uploads/request-url", async (req, res): Promise<void> => {
  if (!(await getAcademyAdmin(req, res))) return;
  const parsed = RequestAdminMediaUploadUrlBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: TYPE_HINT });
    return;
  }
  if (parsed.data.sizeBytes > maxBytesFor(parsed.data.contentType)) {
    res.status(400).json({ error: TYPE_HINT });
    return;
  }
  try {
    const objectPath = createObjectPath();
    const uploadUrl = new URL(await createUploadUrl(objectPath), `${req.protocol}://${req.get("host")}`).toString();
    res.json(RequestAdminMediaUploadUrlResponse.parse({
      uploadUrl,
      objectPath,
      expiresAt: new Date(Date.now() + 15 * 60 * 1000),
    }));
  } catch (error) {
    req.log.error({ err: error }, "Academy media upload URL creation failed");
    res.status(503).json({ error: "O armazenamento de mídias não está disponível." });
  }
});

router.put("/storage/uploads/:id", async (req, res): Promise<void> => {
  const { id } = req.params;
  const expires = typeof req.query.expires === "string" ? req.query.expires : "";
  const sig = typeof req.query.sig === "string" ? req.query.sig : "";
  if (!verifyUploadSignature(id, expires, sig)) {
    res.status(403).json({ error: "O link de envio é inválido ou expirou." });
    return;
  }
  const contentType = String(req.headers["content-type"] ?? "").split(";")[0]!.trim().toLowerCase();
  if (!UPLOAD_TYPES.has(contentType)) {
    res.status(415).json({ error: TYPE_HINT });
    return;
  }
  try {
    await storeUploadedObject(id, contentType, req, maxBytesFor(contentType));
    res.status(200).end();
  } catch (error) {
    if (error instanceof ObjectTooLargeError) {
      res.status(413).json({ error: TYPE_HINT });
      return;
    }
    req.log.error({ err: error }, "Academy media upload failed");
    if (!res.headersSent) res.status(500).json({ error: "Não foi possível guardar o ficheiro." });
  }
});

router.get("/storage/objects/*path", async (req, res): Promise<void> => {
  const wildcardPath = req.params.path;
  const objectPath = `/objects/${Array.isArray(wildcardPath) ? wildcardPath.join("/") : wildcardPath}`;
  const [media] = await db.select({ objectPath: academyMediaTable.objectPath })
    .from(academyMediaTable)
    .where(and(eq(academyMediaTable.objectPath, objectPath), isNull(academyMediaTable.archivedAt)))
    .limit(1);
  if (!media) {
    res.status(404).end();
    return;
  }

  try {
    const file = await getAcademyObjectFile(objectPath);
    if (!file || !(await isAcademyObjectPublic(file))) {
      res.status(404).end();
      return;
    }
    const [metadata] = await file.getMetadata();
    const contentType = String(metadata.contentType ?? "");
    if (!contentType.startsWith("image/") && !contentType.startsWith("video/")) {
      res.status(404).end();
      return;
    }
    const total = Number(metadata.size) || 0;
    res.setHeader("Content-Type", contentType);
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cache-Control", "public, max-age=300, stale-while-revalidate=3600");
    res.setHeader("Accept-Ranges", "bytes");

    // Vídeos: suportar pedidos Range (permite seek/streaming no <video>).
    const rangeHeader = req.headers.range;
    if (total > 0 && typeof rangeHeader === "string" && rangeHeader.startsWith("bytes=")) {
      const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
      if (match) {
        const startRaw = match[1];
        const endRaw = match[2];
        let start = startRaw ? Number(startRaw) : 0;
        let end = endRaw ? Number(endRaw) : total - 1;
        if (!startRaw && endRaw) {
          // sufixo: últimos N bytes
          start = Math.max(0, total - Number(endRaw));
          end = total - 1;
        }
        if (Number.isNaN(start) || Number.isNaN(end) || start > end || start >= total) {
          res.setHeader("Content-Range", `bytes */${total}`);
          res.status(416).end();
          return;
        }
        end = Math.min(end, total - 1);
        res.status(206);
        res.setHeader("Content-Range", `bytes ${start}-${end}/${total}`);
        res.setHeader("Content-Length", String(end - start + 1));
        const ranged = file.createReadStream({ start, end });
        ranged.on("error", (error) => {
          req.log.warn({ err: error }, "Academy media range stream failed");
          if (res.headersSent) res.destroy(error);
          else res.status(404).end();
        });
        ranged.pipe(res);
        return;
      }
    }

    if (total) res.setHeader("Content-Length", String(total));
    const stream = file.createReadStream();
    stream.on("error", (error) => {
      req.log.warn({ err: error }, "Academy media object stream failed");
      if (res.headersSent) res.destroy(error);
      else res.status(404).end();
    });
    stream.pipe(res);
  } catch (error) {
    req.log.warn({ err: error }, "Academy media object could not be served");
    if (!res.headersSent) res.status(404).end();
  }
});

export default router;
