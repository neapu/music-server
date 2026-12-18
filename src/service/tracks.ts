import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { DatabaseSync } from "node:sqlite";
import type { Readable } from "node:stream";
import { env } from "../env.js";

export interface TrackInfo {
    hash: string;
    title: string;
    artist: string;
    album?: string;
    duration: number;
    bitrate: number;
    mime_type: string;
    lyrics?: string;
    cover_hash?: string;
    created_at: string;
}

export interface UploadTrackQuery {
    hash: string;
    title: string;
    artist: string;
    album?: string;
    duration: number;
    bitrate: number;
}

export const MAX_TRACK_SIZE = 1024 ** 3;

const ALLOWED_MIME_TYPES = new Set([
    "audio/mpeg",
    "audio/mp3",
    "audio/flac",
    "audio/x-flac",
    "audio/mp4",
    "audio/m4a",
    "audio/x-m4a",
    "audio/aac",
    "audio/ogg",
    "application/ogg",
    "audio/vorbis",
    "audio/opus",
    "audio/wav",
    "audio/x-wav",
    "audio/wave",
    "audio/vnd.wave",
    "audio/x-ms-wma",
    "audio/x-ape",
    "audio/aiff",
    "audio/x-aiff",
    "audio/webm",
]);

export function isAllowedMime(mime: string): boolean {
    return ALLOWED_MIME_TYPES.has(mime);
}

export class UploadError extends Error {
    constructor(readonly statusCode: number, message: string) {
        super(message);
    }
}

export class TrackService {
    constructor(
        private readonly db: DatabaseSync,
        private readonly storagePath: string = env.MUSIC_STORAGE_PATH
    ) {}

    listTracks(): TrackInfo[] {
        const rows = this.db.prepare(`SELECT * FROM tracks`).all();
        return rows as unknown as TrackInfo[];
    }

    async uploadTrack(
        stream: Readable,
        mime: string,
        query: UploadTrackQuery
    ): Promise<{ track: TrackInfo; existing: boolean }> {
        const hash = query.hash.toLowerCase();
        const found = this.getTrack(hash);
        if (found) {
            return { track: found, existing: true };
        }

        fs.mkdirSync(this.storagePath, { recursive: true });

        const tempPath = path.join(this.storagePath, `.incoming-${Date.now()}-${randomBytes(6).toString("hex")}`);
        const sha = createHash("sha256");
        let received = 0;
        const counter = new Transform({
            transform(chunk, _encoding, callback) {
                received += chunk.length;
                sha.update(chunk);
                if (received > MAX_TRACK_SIZE) {
                    callback(new UploadError(413, "Track exceeds the 1GB size limit"));
                    return;
                }
                callback(null, chunk);
            },
        });

        try {
            await pipeline(stream, counter, fs.createWriteStream(tempPath));

            const actualHash = sha.digest("hex");
            if (actualHash !== hash) {
                throw new UploadError(400, `Hash mismatch: expected ${hash}, but received ${actualHash}`);
            }

            const targetPath = path.join(this.storagePath, hash);
            if (fs.existsSync(targetPath)) {
                // 同内容文件已存在（如入库失败留下的孤儿文件），直接复用
                fs.rmSync(tempPath, { force: true });
            } else {
                try {
                    fs.renameSync(tempPath, targetPath);
                } catch {
                    // Windows 上 rename 不覆盖已存在文件；并发上传同一 hash 时复用先到者
                    fs.rmSync(tempPath, { force: true });
                }
            }

            const result = this.db
                .prepare(
                    `INSERT OR IGNORE INTO tracks (hash, title, artist, album, duration, bitrate, mime_type, created_at)
                     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
                )
                .run(
                    hash,
                    query.title,
                    query.artist,
                    query.album ?? null,
                    query.duration,
                    query.bitrate,
                    mime.toLowerCase(),
                    new Date().toISOString()
                );

            const track = this.getTrack(hash);
            if (!track) {
                throw new Error(`Track ${hash} not found after insert`);
            }
            return { track, existing: Number(result.changes) === 0 };
        } finally {
            fs.rmSync(tempPath, { force: true });
        }
    }

    getTrack(hash: string): TrackInfo | undefined {
        const row = this.db.prepare(`SELECT * FROM tracks WHERE hash = ?`).get(hash);
        return row as unknown as TrackInfo | undefined;
    }

    updateTrack(
        hash: string,
        patch: { title?: string; artist?: string; album?: string | null }
    ): TrackInfo | undefined {
        const sets: string[] = [];
        const values: (string | null)[] = [];
        if (patch.title !== undefined) {
            sets.push("title = ?");
            values.push(patch.title);
        }
        if (patch.artist !== undefined) {
            sets.push("artist = ?");
            values.push(patch.artist);
        }
        if (patch.album !== undefined) {
            sets.push("album = ?");
            values.push(patch.album);
        }
        values.push(hash);
        const result = this.db.prepare(`UPDATE tracks SET ${sets.join(", ")} WHERE hash = ?`).run(...values);
        if (Number(result.changes) === 0) {
            return undefined;
        }
        return this.getTrack(hash);
    }

    deleteTrack(hash: string): boolean {
        const result = this.db.prepare(`DELETE FROM tracks WHERE hash = ?`).run(hash);
        if (Number(result.changes) === 0) {
            return false;
        }
        try {
            fs.rmSync(path.join(this.storagePath, hash), { force: true });
        } catch {
            // Windows 上文件被占用等场景删除失败：记录已删，残留文件会在同 hash 上传时被复用
        }
        return true;
    }

    resolveTrackFile(hash: string): { track: TrackInfo; filePath: string } | undefined {
        const track = this.getTrack(hash);
        if (!track) return undefined;
        const filePath = path.join(this.storagePath, hash);
        if (!fs.existsSync(filePath)) return undefined;
        return { track, filePath };
    }
}
