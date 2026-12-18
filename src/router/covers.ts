import { Router } from "express";
import { CoverService, MAX_COVER_SIZE, isAllowedImageMime } from "../service/covers.js";
import { UploadError, HASH_PATTERN, paramHash } from "../service/storage.js";

export function createCoverRouter(coverService: CoverService) {
    const router = Router();
    router.post("/", async (req, res) => {
        const mime = (req.headers["content-type"] ?? "").split(";")[0].trim().toLowerCase();
        if (!isAllowedImageMime(mime)) {
            res.status(415).json({ error: `Unsupported media type: ${mime || "(missing Content-Type)"}` });
            return;
        }

        const contentLength = Number(req.headers["content-length"]);
        if (Number.isFinite(contentLength) && contentLength > MAX_COVER_SIZE) {
            res.status(413).json({ error: "Cover exceeds the 10MB size limit" });
            return;
        }

        const rawHash = typeof req.query.hash === "string" ? req.query.hash.trim().toLowerCase() : "";
        if (!HASH_PATTERN.test(rawHash)) {
            res.status(400).json({ error: "query.hash is required and must be a sha-256 hex digest (64 hex chars)" });
            return;
        }

        try {
            const { cover, existing } = await coverService.uploadCover(req, mime, rawHash);
            res.status(existing ? 200 : 201).json(cover);
        } catch (err) {
            if (err instanceof UploadError) {
                res.status(err.statusCode).json({ error: err.message });
            } else {
                throw err;
            }
        }
    });
    router.get("/:hash", (req, res) => {
        const hash = paramHash(req);
        if (!hash) {
            res.status(400).json({ error: "hash must be a sha-256 hex digest (64 hex chars)" });
            return;
        }
        const resolved = coverService.resolveCoverFile(hash);
        if (!resolved) {
            res.status(404).json({ error: "Cover not found" });
            return;
        }
        // 文件无扩展名，send 无法按扩展名推断 MIME，需显式用入库时的 mime_type；
        // 存储目录为点前缀（开发 .data / 生产 ~/.neapu-music），send 默认 dotfiles:'ignore' 会 404
        res.sendFile(resolved.filePath, {
            headers: { "Content-Type": resolved.cover.mime_type },
            dotfiles: "allow",
        });
    });
    router.delete("/:hash", (req, res) => {
        const hash = paramHash(req);
        if (!hash) {
            res.status(400).json({ error: "hash must be a sha-256 hex digest (64 hex chars)" });
            return;
        }
        const deleted = coverService.deleteCover(hash);
        if (!deleted) {
            res.status(404).json({ error: "Cover not found" });
            return;
        }
        // 引用该封面的 tracks.cover_hash 由外键 ON DELETE SET NULL 自动置空
        res.status(204).send();
    });
    return router;
}
