import { Router } from "express";
import { TrackService, UploadError, MAX_TRACK_SIZE, isAllowedMime } from "../service/tracks.js";
import type { UploadTrackQuery } from "../service/tracks.js";

const HASH_PATTERN = /^[0-9a-f]{64}$/;

export function createTrackRouter(trackService: TrackService) {
    const router = Router();
    router.get("/", (req, res) => {
        const tracks = trackService.listTracks();
        res.json(tracks);
    });
    router.get("/:hash/stream", (req, res) => {
        const hash = paramHash(req);
        if (!hash) {
            res.status(400).json({ error: "hash must be a sha-256 hex digest (64 hex chars)" });
            return;
        }
        const resolved = trackService.resolveTrackFile(hash);
        if (!resolved) {
            res.status(404).json({ error: "Track not found" });
            return;
        }
        // 文件无扩展名，send 无法按扩展名推断 MIME，需显式用入库时的 mime_type；
        // 存储目录为点前缀（开发 .data / 生产 ~/.neapu-music），send 默认 dotfiles:'ignore' 会 404
        res.sendFile(resolved.filePath, {
            headers: { "Content-Type": resolved.track.mime_type },
            dotfiles: "allow",
        });
    });
    router.get("/:hash", (req, res) => {
        const hash = paramHash(req);
        if (!hash) {
            res.status(400).json({ error: "hash must be a sha-256 hex digest (64 hex chars)" });
            return;
        }
        const track = trackService.getTrack(hash);
        if (!track) {
            res.status(404).json({ error: "Track not found" });
            return;
        }
        res.json(track);
    });
    router.patch("/:hash", (req, res) => {
        const hash = paramHash(req);
        if (!hash) {
            res.status(400).json({ error: "hash must be a sha-256 hex digest (64 hex chars)" });
            return;
        }
        let patch: TrackPatch;
        try {
            patch = parsePatchBody(req.body);
        } catch (err) {
            res.status(400).json({ error: err instanceof Error ? err.message : "Invalid request body" });
            return;
        }
        const track = trackService.updateTrack(hash, patch);
        if (!track) {
            res.status(404).json({ error: "Track not found" });
            return;
        }
        res.json(track);
    });
    router.delete("/:hash", (req, res) => {
        const hash = paramHash(req);
        if (!hash) {
            res.status(400).json({ error: "hash must be a sha-256 hex digest (64 hex chars)" });
            return;
        }
        const deleted = trackService.deleteTrack(hash);
        if (!deleted) {
            res.status(404).json({ error: "Track not found" });
            return;
        }
        res.status(204).send();
    });
    router.post("/", async (req, res) => {
        const mime = (req.headers["content-type"] ?? "").split(";")[0].trim().toLowerCase();
        if (!isAllowedMime(mime)) {
            res.status(415).json({ error: `Unsupported media type: ${mime || "(missing Content-Type)"}` });
            return;
        }

        const contentLength = Number(req.headers["content-length"]);
        if (Number.isFinite(contentLength) && contentLength > MAX_TRACK_SIZE) {
            res.status(413).json({ error: "Track exceeds the 1GB size limit" });
            return;
        }

        let query: UploadTrackQuery;
        try {
            query = parseUploadQuery(req.query);
        } catch (err) {
            res.status(400).json({ error: err instanceof Error ? err.message : "Invalid upload query" });
            return;
        }

        try {
            const { track, existing } = await trackService.uploadTrack(req, mime, query);
            res.status(existing ? 200 : 201).json(track);
        } catch (err) {
            if (err instanceof UploadError) {
                res.status(err.statusCode).json({ error: err.message });
            } else {
                throw err;
            }
        }
    });
    return router;
}

function paramHash(req: { params: Record<string, string> }): string | undefined {
    const hash = (req.params.hash ?? "").toLowerCase();
    return HASH_PATTERN.test(hash) ? hash : undefined;
}

interface TrackPatch {
    title?: string;
    artist?: string;
    album?: string | null;
}

function parsePatchBody(body: unknown): TrackPatch {
    if (body === undefined || body === null || typeof body !== "object" || Array.isArray(body)) {
        throw new UploadError(400, "request body must be a JSON object");
    }
    const b = body as Record<string, unknown>;
    const patch: TrackPatch = {};
    if ("title" in b) {
        if (typeof b.title !== "string" || !b.title.trim()) {
            throw new UploadError(400, "patch.title is required and must be a non-blank string");
        }
        patch.title = b.title.trim();
    }
    if ("artist" in b) {
        if (typeof b.artist !== "string") {
            throw new UploadError(400, "patch.artist must be a string");
        }
        patch.artist = b.artist.trim();
    }
    if ("album" in b) {
        if (b.album === null) {
            patch.album = null;
        } else if (typeof b.album === "string") {
            // 与上传语义一致：空白视为清空专辑
            patch.album = b.album.trim() || null;
        } else {
            throw new UploadError(400, "patch.album must be a string or null");
        }
    }
    if (patch.title === undefined && patch.artist === undefined && patch.album === undefined) {
        throw new UploadError(400, "at least one of patch.title / patch.artist / patch.album is required");
    }
    return patch;
}

function parseUploadQuery(query: unknown): UploadTrackQuery {
    const q = (query ?? {}) as Record<string, unknown>;
    const hash = typeof q.hash === "string" ? q.hash.trim().toLowerCase() : "";
    if (!HASH_PATTERN.test(hash)) {
        throw new UploadError(400, "query.hash is required and must be a sha-256 hex digest (64 hex chars)");
    }
    const title = requiredString(q.title, "query.title");
    const artist = optionalString(q.artist) ?? "";
    const album = optionalString(q.album);
    const duration = requiredNumber(q.duration, "duration");
    const bitrate = requiredNumber(q.bitrate, "bitrate");
    return {
        hash,
        title,
        artist,
        album,
        duration,
        bitrate,
    };
}

function requiredString(value: unknown, label: string): string {
    if (typeof value !== "string" || !value.trim()) {
        throw new UploadError(400, `${label} is required`);
    }
    return value.trim();
}

function optionalString(value: unknown): string | undefined {
    if (typeof value !== "string" || !value.trim()) return undefined;
    return value.trim();
}

function requiredNumber(value: unknown, name: string): number {
    if (value === undefined || value === "") {
        throw new UploadError(400, `query.${name} is required`);
    }
    const num = Number(value);
    if (!Number.isFinite(num) || num < 0) {
        throw new UploadError(400, `query.${name} must be a non-negative number`);
    }
    return num;
}
