import type { DatabaseSync } from "node:sqlite";
import type { Readable } from "node:stream";

export interface TrackInfo {
    hash: string;
    title: string;
    artist: string;
    album?: string;
    duration?: number;
    bitrate?: number;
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
    duration?: number;
    bitrate?: number;
}

export class TrackService {
    constructor(
        private readonly db: DatabaseSync
    ) {}

    listTracks(): TrackInfo[] {
        const rows = this.db.prepare(`SELECT * FROM tracks`).all();
        return rows as unknown as TrackInfo[];
    }

    uploadTrack(stream: Readable, mime: string, query: UploadTrackQuery) {
        // Implementation goes here
    }
}