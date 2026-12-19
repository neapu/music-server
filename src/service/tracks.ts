import fs from "node:fs";
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";
import type { Readable } from "node:stream";
import { env } from "../env.js";
import { UploadError, receiveHashedFile } from "./storage.js";

export interface TrackInfo {
    hash: string;
    title: string;
    artist: string;
    album?: string;
    duration: number;
    bitrate: number;
    sample_rate: number | null;
    bits_per_sample: number | null;
    codec: string | null;
    lossless: boolean | null;
    mime_type: string;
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
    sample_rate?: number;
    bits_per_sample?: number;
    codec?: string;
    lossless?: boolean;
    cover_hash?: string;
}

export const MAX_TRACK_SIZE = 1024 ** 3;
const TRACK_TOO_LARGE_MESSAGE = "Track exceeds the 1GB size limit";

export const MAX_LYRICS_SIZE = 1024 * 1024;

// TrackInfo 不含歌词：歌词全文仅通过 /:hash/lyrics 接口读写
export const TRACK_COLUMNS =
    "hash, title, artist, album, duration, bitrate, sample_rate, bits_per_sample, codec, lossless, mime_type, cover_hash, created_at";

export function mapTrackRow(row: Record<string, unknown>): TrackInfo {
    const rawLossless = row.lossless;
    const lossless =
        rawLossless === null || rawLossless === undefined ? null : Boolean(rawLossless);
    return {
        ...(row as unknown as Omit<TrackInfo, "sample_rate" | "bits_per_sample" | "codec" | "lossless">),
        sample_rate: typeof row.sample_rate === "number" ? row.sample_rate : null,
        bits_per_sample: typeof row.bits_per_sample === "number" ? row.bits_per_sample : null,
        codec: typeof row.codec === "string" ? row.codec : null,
        lossless,
    };
}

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

export class TrackService {
    constructor(
        private readonly db: DatabaseSync,
        private readonly storagePath: string = env.MUSIC_STORAGE_PATH
    ) {}

    listTracks(): TrackInfo[] {
        const rows = this.db.prepare(`SELECT ${TRACK_COLUMNS} FROM tracks`).all() as Record<string, unknown>[];
        return rows.map(mapTrackRow);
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

        await receiveHashedFile(stream, {
            expectedHash: hash,
            storagePath: this.storagePath,
            maxSize: MAX_TRACK_SIZE,
            tooLargeMessage: TRACK_TOO_LARGE_MESSAGE,
        });

        const result = this.db
            .prepare(
                `INSERT OR IGNORE INTO tracks (
                    hash, title, artist, album, duration, bitrate,
                    sample_rate, bits_per_sample, codec, lossless,
                    mime_type, cover_hash, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
            )
            .run(
                hash,
                query.title,
                query.artist,
                query.album ?? null,
                query.duration,
                query.bitrate,
                query.sample_rate ?? null,
                query.bits_per_sample ?? null,
                query.codec ?? null,
                query.lossless === undefined ? null : query.lossless ? 1 : 0,
                mime.toLowerCase(),
                query.cover_hash ?? null,
                new Date().toISOString()
            );

        const track = this.getTrack(hash);
        if (!track) {
            throw new Error(`Track ${hash} not found after insert`);
        }
        return { track, existing: Number(result.changes) === 0 };
    }

    getTrack(hash: string): TrackInfo | undefined {
        const row = this.db.prepare(`SELECT ${TRACK_COLUMNS} FROM tracks WHERE hash = ?`).get(hash) as
            | Record<string, unknown>
            | undefined;
        return row ? mapTrackRow(row) : undefined;
    }

    setLyrics(hash: string, text: string): TrackInfo | undefined {
        const result = this.db.prepare(`UPDATE tracks SET lyrics = ? WHERE hash = ?`).run(text, hash);
        if (Number(result.changes) === 0) {
            return undefined;
        }
        return this.getTrack(hash);
    }

    getLyrics(hash: string): string | undefined {
        const row = this.db.prepare(`SELECT lyrics FROM tracks WHERE hash = ?`).get(hash) as
            | { lyrics: string | null }
            | undefined;
        return row?.lyrics ?? undefined;
    }

    deleteLyrics(hash: string): boolean {
        const result = this.db
            .prepare(`UPDATE tracks SET lyrics = NULL WHERE hash = ? AND lyrics IS NOT NULL`)
            .run(hash);
        return Number(result.changes) > 0;
    }

    updateTrack(
        hash: string,
        patch: { title?: string; artist?: string; album?: string | null; cover_hash?: string | null }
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
        if (patch.cover_hash !== undefined) {
            sets.push("cover_hash = ?");
            values.push(patch.cover_hash);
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
