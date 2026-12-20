import { Router } from "express";
import type { Request } from "express";
import { PlaylistService } from "../service/playlists.js";
import { TrackService } from "../service/tracks.js";
import { UploadError, HASH_PATTERN, paramHash } from "../service/storage.js";

const ID_PATTERN = /^[1-9]\d*$/;

function paramId(req: Request): number | undefined {
    const raw = String(req.params.id ?? "");
    return ID_PATTERN.test(raw) ? Number(raw) : undefined;
}

function parseName(body: unknown): string {
    if (body === undefined || body === null || typeof body !== "object" || Array.isArray(body)) {
        throw new UploadError(400, "request body must be a JSON object");
    }
    const name = (body as Record<string, unknown>).name;
    if (typeof name !== "string" || !name.trim()) {
        throw new UploadError(400, "name is required and must be a non-blank string");
    }
    return name.trim();
}

function parseTrackHashRef(body: unknown): string {
    if (body === undefined || body === null || typeof body !== "object" || Array.isArray(body)) {
        throw new UploadError(400, "request body must be a JSON object");
    }
    const hash = (body as Record<string, unknown>).hash;
    if (typeof hash !== "string" || !HASH_PATTERN.test(hash.trim().toLowerCase())) {
        throw new UploadError(400, "hash is required and must be a sha-256 hex digest (64 hex chars)");
    }
    return hash.trim().toLowerCase();
}

function parseReorderPlaylistsBody(body: unknown): number[] {
    if (body === undefined || body === null || typeof body !== "object" || Array.isArray(body)) {
        throw new UploadError(400, "request body must be a JSON object");
    }
    const ids = (body as Record<string, unknown>).ids;
    if (!Array.isArray(ids)) {
        throw new UploadError(400, "ids is required and must be an array of playlist ids");
    }
    for (const item of ids) {
        if (typeof item !== "number" || !Number.isSafeInteger(item) || item <= 0) {
            throw new UploadError(400, "ids must all be positive integers");
        }
    }
    return ids;
}

function parseReorderBody(body: unknown): string[] {
    if (body === undefined || body === null || typeof body !== "object" || Array.isArray(body)) {
        throw new UploadError(400, "request body must be a JSON object");
    }
    const hashes = (body as Record<string, unknown>).hashes;
    if (!Array.isArray(hashes)) {
        throw new UploadError(400, "hashes is required and must be an array of track hashes");
    }
    const normalized: string[] = [];
    for (const item of hashes) {
        if (typeof item !== "string" || !HASH_PATTERN.test(item.trim().toLowerCase())) {
            throw new UploadError(400, "hashes must all be sha-256 hex digests (64 hex chars)");
        }
        normalized.push(item.trim().toLowerCase());
    }
    return normalized;
}

export function createPlaylistRouter(playlistService: PlaylistService, trackService: TrackService) {
    const router = Router();

    router.post("/", (req, res) => {
        let name: string;
        try {
            name = parseName(req.body);
        } catch (err) {
            res.status(400).json({ error: err instanceof Error ? err.message : "Invalid request body" });
            return;
        }
        res.status(201).json(playlistService.createPlaylist(name));
    });

    router.get("/", (req, res) => {
        res.json(playlistService.listPlaylists());
    });

    router.put("/", (req, res) => {
        let ids: number[];
        try {
            ids = parseReorderPlaylistsBody(req.body);
        } catch (err) {
            res.status(400).json({ error: err instanceof Error ? err.message : "Invalid request body" });
            return;
        }
        const result = playlistService.reorderPlaylists(ids);
        if (result === "mismatch") {
            res.status(400).json({ error: "ids must contain exactly the playlists currently existing" });
            return;
        }
        res.json(result);
    });

    router.get("/:id", (req, res) => {
        const id = paramId(req);
        if (id === undefined) {
            res.status(400).json({ error: "playlist id must be a positive integer" });
            return;
        }
        const detail = playlistService.getPlaylistDetail(id);
        if (!detail) {
            res.status(404).json({ error: "Playlist not found" });
            return;
        }
        res.json(detail);
    });

    router.patch("/:id", (req, res) => {
        const id = paramId(req);
        if (id === undefined) {
            res.status(400).json({ error: "playlist id must be a positive integer" });
            return;
        }
        let name: string;
        try {
            name = parseName(req.body);
        } catch (err) {
            res.status(400).json({ error: err instanceof Error ? err.message : "Invalid request body" });
            return;
        }
        const playlist = playlistService.renamePlaylist(id, name);
        if (!playlist) {
            res.status(404).json({ error: "Playlist not found" });
            return;
        }
        res.json(playlist);
    });

    router.delete("/:id", (req, res) => {
        const id = paramId(req);
        if (id === undefined) {
            res.status(400).json({ error: "playlist id must be a positive integer" });
            return;
        }
        const deleted = playlistService.deletePlaylist(id);
        if (!deleted) {
            res.status(404).json({ error: "Playlist not found" });
            return;
        }
        res.status(204).send();
    });

    router.post("/:id/tracks", (req, res) => {
        const id = paramId(req);
        if (id === undefined) {
            res.status(400).json({ error: "playlist id must be a positive integer" });
            return;
        }
        let hash: string;
        try {
            hash = parseTrackHashRef(req.body);
        } catch (err) {
            res.status(400).json({ error: err instanceof Error ? err.message : "Invalid request body" });
            return;
        }
        if (!trackService.getTrack(hash)) {
            res.status(400).json({ error: `hash refers to a track that does not exist: ${hash}` });
            return;
        }
        const result = playlistService.addTrack(id, hash);
        if (result === undefined) {
            res.status(404).json({ error: "Playlist not found" });
            return;
        }
        if (result === "duplicate") {
            res.status(409).json({ error: "Track already in playlist" });
            return;
        }
        res.status(201).json(result);
    });

    router.put("/:id/tracks", (req, res) => {
        const id = paramId(req);
        if (id === undefined) {
            res.status(400).json({ error: "playlist id must be a positive integer" });
            return;
        }
        let hashes: string[];
        try {
            hashes = parseReorderBody(req.body);
        } catch (err) {
            res.status(400).json({ error: err instanceof Error ? err.message : "Invalid request body" });
            return;
        }
        const result = playlistService.reorderTracks(id, hashes);
        if (result === undefined) {
            res.status(404).json({ error: "Playlist not found" });
            return;
        }
        if (result === "mismatch") {
            res.status(400).json({ error: "hashes must contain exactly the tracks currently in the playlist" });
            return;
        }
        res.json(result);
    });

    router.delete("/:id/tracks/:hash", (req, res) => {
        const id = paramId(req);
        if (id === undefined) {
            res.status(400).json({ error: "playlist id must be a positive integer" });
            return;
        }
        const hash = paramHash(req);
        if (!hash) {
            res.status(400).json({ error: "hash must be a sha-256 hex digest (64 hex chars)" });
            return;
        }
        if (!playlistService.getPlaylist(id)) {
            res.status(404).json({ error: "Playlist not found" });
            return;
        }
        const result = playlistService.removeTrack(id, hash);
        if (result === "not_in_playlist") {
            res.status(404).json({ error: "Track not found in playlist" });
            return;
        }
        res.status(204).send();
    });

    return router;
}
