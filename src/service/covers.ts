import fs from "node:fs";
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";
import type { Readable } from "node:stream";
import { env } from "../env.js";
import { receiveHashedFile } from "./storage.js";

export const MAX_COVER_SIZE = 10 * 1024 * 1024;
const COVER_TOO_LARGE_MESSAGE = "Cover exceeds the 10MB size limit";

const ALLOWED_IMAGE_MIME_TYPES = new Set([
    "image/jpeg",
    "image/png",
    "image/webp",
    "image/gif",
    "image/bmp",
    "image/avif",
]);

export function isAllowedImageMime(mime: string): boolean {
    return ALLOWED_IMAGE_MIME_TYPES.has(mime);
}

export interface CoverInfo {
    hash: string;
    mime_type: string;
    created_at: string;
}

export class CoverService {
    constructor(
        private readonly db: DatabaseSync,
        private readonly storagePath: string = env.MUSIC_STORAGE_PATH
    ) {}

    async uploadCover(
        stream: Readable,
        mime: string,
        hash: string
    ): Promise<{ cover: CoverInfo; existing: boolean }> {
        const normalized = hash.toLowerCase();
        const found = this.getCover(normalized);
        if (found) {
            return { cover: found, existing: true };
        }

        await receiveHashedFile(stream, {
            expectedHash: normalized,
            storagePath: this.storagePath,
            maxSize: MAX_COVER_SIZE,
            tooLargeMessage: COVER_TOO_LARGE_MESSAGE,
        });

        const result = this.db
            .prepare(`INSERT OR IGNORE INTO covers (hash, mime_type, created_at) VALUES (?, ?, ?)`)
            .run(normalized, mime.toLowerCase(), new Date().toISOString());

        const cover = this.getCover(normalized);
        if (!cover) {
            throw new Error(`Cover ${normalized} not found after insert`);
        }
        return { cover, existing: Number(result.changes) === 0 };
    }

    getCover(hash: string): CoverInfo | undefined {
        const row = this.db.prepare(`SELECT hash, mime_type, created_at FROM covers WHERE hash = ?`).get(hash);
        return row as unknown as CoverInfo | undefined;
    }

    resolveCoverFile(hash: string): { cover: CoverInfo; filePath: string } | undefined {
        const cover = this.getCover(hash);
        if (!cover) return undefined;
        const filePath = path.join(this.storagePath, hash);
        if (!fs.existsSync(filePath)) return undefined;
        return { cover, filePath };
    }

    deleteCover(hash: string): boolean {
        const result = this.db.prepare(`DELETE FROM covers WHERE hash = ?`).run(hash);
        if (Number(result.changes) === 0) {
            return false;
        }
        try {
            fs.rmSync(path.join(this.storagePath, hash), { force: true });
        } catch {
            // 文件被占用等场景：记录已删（tracks.cover_hash 已由外键置 null），残留文件无害
        }
        return true;
    }
}
