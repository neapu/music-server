import { Router } from "express";
import { TrackService, UploadError, MAX_TRACK_SIZE, isAllowedMime } from "../service/tracks.js";
import type { UploadTrackQuery } from "../service/tracks.js";

export function createTrackRouter(trackService: TrackService) {
    const router = Router();
    router.get("/", (req, res) => {
        const tracks = trackService.listTracks();
        res.json(tracks);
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

function parseUploadQuery(query: unknown): UploadTrackQuery {
    const q = (query ?? {}) as Record<string, unknown>;
    const hash = typeof q.hash === "string" ? q.hash.trim().toLowerCase() : "";
    if (!/^[0-9a-f]{64}$/.test(hash)) {
        throw new UploadError(400, "query.hash is required and must be a sha-256 hex digest (64 hex chars)");
    }
    const title = requiredString(q.title, "title");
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

function requiredString(value: unknown, name: string): string {
    if (typeof value !== "string" || !value.trim()) {
        throw new UploadError(400, `query.${name} is required`);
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
