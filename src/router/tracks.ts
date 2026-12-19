import { Router } from "express";
import { TrackService, MAX_TRACK_SIZE, MAX_LYRICS_SIZE, isAllowedMime } from "../service/tracks.js";
import type { UploadTrackQuery } from "../service/tracks.js";
import { CoverService } from "../service/covers.js";
import { UploadError, HASH_PATTERN, paramHash } from "../service/storage.js";
import type { Readable } from "node:stream";

export function createTrackRouter(trackService: TrackService, coverService: CoverService) {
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
            patch = parsePatchBody(req.body, coverService);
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
    router.put("/:hash/lyrics", async (req, res) => {
        const hash = paramHash(req);
        if (!hash) {
            res.status(400).json({ error: "hash must be a sha-256 hex digest (64 hex chars)" });
            return;
        }
        let text: string;
        try {
            const body = await readTextBody(req, MAX_LYRICS_SIZE, "Lyrics exceed the 1MB size limit");
            text = body.toString("utf8");
        } catch (err) {
            if (err instanceof UploadError) {
                res.status(err.statusCode).json({ error: err.message });
            } else {
                throw err;
            }
            return;
        }
        if (!text) {
            res.status(400).json({ error: "lyrics must not be empty" });
            return;
        }
        const track = trackService.setLyrics(hash, text);
        if (!track) {
            res.status(404).json({ error: "Track not found" });
            return;
        }
        res.json(track);
    });
    router.get("/:hash/lyrics", (req, res) => {
        const hash = paramHash(req);
        if (!hash) {
            res.status(400).json({ error: "hash must be a sha-256 hex digest (64 hex chars)" });
            return;
        }
        const lyrics = trackService.getLyrics(hash);
        if (lyrics === undefined) {
            res.status(404).json({ error: "Lyrics not found" });
            return;
        }
        res.type("text/plain; charset=utf-8").send(lyrics);
    });
    router.delete("/:hash/lyrics", (req, res) => {
        const hash = paramHash(req);
        if (!hash) {
            res.status(400).json({ error: "hash must be a sha-256 hex digest (64 hex chars)" });
            return;
        }
        const deleted = trackService.deleteLyrics(hash);
        if (!deleted) {
            res.status(404).json({ error: "Lyrics not found" });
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
            query = parseUploadQuery(req.query, coverService);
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

/** 接收原始文本请求体（累积为 Buffer），超过 maxSize 即暂停接收并抛 UploadError(413) */
function readTextBody(req: Readable, maxSize: number, tooLargeMessage: string): Promise<Buffer> {
    return new Promise((resolve, reject) => {
        const chunks: Buffer[] = [];
        let received = 0;
        req.on("data", (chunk: Buffer) => {
            received += chunk.length;
            if (received > maxSize) {
                // 暂停而非 destroy：让 413 响应能发出，连接随后随未读完的请求体一起关闭
                req.pause();
                reject(new UploadError(413, tooLargeMessage));
                return;
            }
            chunks.push(chunk);
        });
        req.on("end", () => resolve(Buffer.concat(chunks)));
        req.on("error", reject);
    });
}

interface TrackPatch {
    title?: string;
    artist?: string;
    album?: string | null;
    cover_hash?: string | null;
}

function parsePatchBody(body: unknown, coverService: CoverService): TrackPatch {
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
    if ("cover_hash" in b) {
        if (b.cover_hash === null) {
            patch.cover_hash = null;
        } else if (typeof b.cover_hash === "string" && HASH_PATTERN.test(b.cover_hash.trim().toLowerCase())) {
            const coverHash = b.cover_hash.trim().toLowerCase();
            if (!coverService.getCover(coverHash)) {
                throw new UploadError(400, `patch.cover_hash refers to a cover that does not exist: ${coverHash}`);
            }
            patch.cover_hash = coverHash;
        } else {
            throw new UploadError(400, "patch.cover_hash must be null or a sha-256 hex digest of an existing cover");
        }
    }
    if (
        patch.title === undefined &&
        patch.artist === undefined &&
        patch.album === undefined &&
        patch.cover_hash === undefined
    ) {
        throw new UploadError(400, "at least one of patch.title / patch.artist / patch.album / patch.cover_hash is required");
    }
    return patch;
}

function parseUploadQuery(query: unknown, coverService: CoverService): UploadTrackQuery {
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
    const sample_rate = optionalPositiveInt(q.sample_rate, "sample_rate");
    const bits_per_sample = optionalPositiveInt(q.bits_per_sample, "bits_per_sample");
    const codec = optionalCodec(q.codec);
    const lossless = optionalBoolean(q.lossless, "lossless");

    // 可选：上传时直接绑定已上传的封面
    const rawCoverHash = optionalString(q.cover_hash);
    let cover_hash: string | undefined;
    if (rawCoverHash !== undefined) {
        const normalizedCover = rawCoverHash.toLowerCase();
        if (!HASH_PATTERN.test(normalizedCover)) {
            throw new UploadError(400, "query.cover_hash must be a sha-256 hex digest of an existing cover");
        }
        if (!coverService.getCover(normalizedCover)) {
            throw new UploadError(400, `query.cover_hash refers to a cover that does not exist: ${normalizedCover}`);
        }
        cover_hash = normalizedCover;
    }

    return {
        hash,
        title,
        artist,
        album,
        duration,
        bitrate,
        sample_rate,
        bits_per_sample,
        codec,
        lossless,
        cover_hash,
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

function optionalCodec(value: unknown): string | undefined {
    const str = optionalString(value);
    if (str === undefined) return undefined;
    if (str.length > 64) {
        throw new UploadError(400, "query.codec must be at most 64 characters");
    }
    return str;
}

function optionalPositiveInt(value: unknown, name: string): number | undefined {
    if (value === undefined || value === "") return undefined;
    const num = Number(value);
    if (!Number.isInteger(num) || num <= 0) {
        throw new UploadError(400, `query.${name} must be a positive integer`);
    }
    return num;
}

function optionalBoolean(value: unknown, name: string): boolean | undefined {
    if (value === undefined || value === "") return undefined;
    if (typeof value === "boolean") return value;
    if (typeof value === "string") {
        const normalized = value.trim().toLowerCase();
        if (normalized === "") return undefined;
        if (normalized === "true" || normalized === "1") return true;
        if (normalized === "false" || normalized === "0") return false;
    }
    throw new UploadError(400, `query.${name} must be a boolean (true/false/1/0)`);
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
