import type { DatabaseSync } from "node:sqlite";
import { TRACK_COLUMNS, mapTrackRow } from "./tracks.js";
import type { TrackInfo } from "./tracks.js";

export interface PlaylistInfo {
    id: number;
    name: string;
    position: number;
    track_count: number;
    created_at: string;
}

export interface PlaylistDetail extends PlaylistInfo {
    tracks: TrackInfo[];
}

export class PlaylistService {
    constructor(private readonly db: DatabaseSync) {}

    createPlaylist(name: string): PlaylistInfo {
        let insertedId: number;
        this.db.exec("BEGIN");
        try {
            const next = this.db
                .prepare(`SELECT COALESCE(MAX(position), 0) + 1 AS pos FROM playlists`)
                .get() as { pos: number };
            const result = this.db
                .prepare(`INSERT INTO playlists (name, position, created_at) VALUES (?, ?, ?)`)
                .run(name, Number(next.pos), new Date().toISOString());
            insertedId = Number(result.lastInsertRowid);
            this.db.exec("COMMIT");
        } catch (err) {
            this.db.exec("ROLLBACK");
            throw err;
        }
        const playlist = this.getPlaylist(insertedId);
        if (!playlist) {
            throw new Error(`Playlist not found after insert`);
        }
        return playlist;
    }

    listPlaylists(): PlaylistInfo[] {
        const rows = this.db
            .prepare(
                `SELECT p.id, p.name, p.position, p.created_at, COUNT(pt.track_hash) AS track_count
                 FROM playlists p
                 LEFT JOIN playlist_tracks pt ON pt.playlist_id = p.id
                 GROUP BY p.id
                 ORDER BY p.position ASC, p.id ASC`
            )
            .all();
        return rows as unknown as PlaylistInfo[];
    }

    getPlaylist(id: number): PlaylistInfo | undefined {
        const row = this.db
            .prepare(
                `SELECT p.id, p.name, p.position, p.created_at, COUNT(pt.track_hash) AS track_count
                 FROM playlists p
                 LEFT JOIN playlist_tracks pt ON pt.playlist_id = p.id
                 WHERE p.id = ?
                 GROUP BY p.id`
            )
            .get(id);
        return row as unknown as PlaylistInfo | undefined;
    }

    /** 歌单详情；歌单不存在返回 undefined，空歌单 tracks 为 [] */
    getPlaylistDetail(id: number): PlaylistDetail | undefined {
        const playlist = this.getPlaylist(id);
        if (!playlist) return undefined;
        const tracks = this.getPlaylistTracks(id) ?? [];
        return { ...playlist, tracks };
    }

    /** 歌单内曲目（按 position 排序）；歌单不存在返回 undefined，空歌单为 [] */
    getPlaylistTracks(id: number): TrackInfo[] | undefined {
        if (!this.getPlaylist(id)) return undefined;
        const rows = this.db
            .prepare(
                `SELECT ${TRACK_COLUMNS}
                 FROM playlist_tracks pt
                 JOIN tracks t ON t.hash = pt.track_hash
                 WHERE pt.playlist_id = ?
                 ORDER BY pt.position`
            )
            .all(id) as Record<string, unknown>[];
        return rows.map(mapTrackRow);
    }

    renamePlaylist(id: number, name: string): PlaylistInfo | undefined {
        const result = this.db.prepare(`UPDATE playlists SET name = ? WHERE id = ?`).run(name, id);
        if (Number(result.changes) === 0) {
            return undefined;
        }
        return this.getPlaylist(id);
    }

    deletePlaylist(id: number): boolean {
        this.db.exec("BEGIN");
        try {
            const row = this.db
                .prepare(`SELECT position FROM playlists WHERE id = ?`)
                .get(id) as { position: number } | undefined;
            if (!row) {
                this.db.exec("ROLLBACK");
                return false;
            }
            this.db.prepare(`DELETE FROM playlists WHERE id = ?`).run(id);
            this.db
                .prepare(`UPDATE playlists SET position = position - 1 WHERE position > ?`)
                .run(Number(row.position));
            this.db.exec("COMMIT");
            return true;
        } catch (err) {
            this.db.exec("ROLLBACK");
            throw err;
        }
    }

    /** 全量重排歌单显示顺序：ids 必须与现有歌单集合完全一致（仅顺序不同） */
    reorderPlaylists(ids: number[]): PlaylistInfo[] | "mismatch" {
        const existing = this.listPlaylistIds();
        const existingSet = new Set(existing);
        const newSet = new Set(ids);
        if (
            existing.length !== ids.length ||
            newSet.size !== ids.length ||
            ids.some((id) => !existingSet.has(id))
        ) {
            return "mismatch";
        }

        const update = this.db.prepare(`UPDATE playlists SET position = ? WHERE id = ?`);
        this.db.exec("BEGIN");
        try {
            ids.forEach((id, index) => update.run(index + 1, id));
            this.db.exec("COMMIT");
        } catch (err) {
            this.db.exec("ROLLBACK");
            throw err;
        }

        return this.listPlaylists();
    }

    /** 追加曲目到歌单末尾；undefined=歌单不存在，"duplicate"=该曲目已在歌单中 */
    addTrack(id: number, hash: string): PlaylistDetail | "duplicate" | undefined {
        if (!this.getPlaylist(id)) return undefined;
        const duplicate = this.db
            .prepare(`SELECT 1 FROM playlist_tracks WHERE playlist_id = ? AND track_hash = ?`)
            .get(id, hash);
        if (duplicate) return "duplicate";

        const next = this.db
            .prepare(`SELECT COALESCE(MAX(position), 0) + 1 AS pos FROM playlist_tracks WHERE playlist_id = ?`)
            .get(id) as { pos: number };
        this.db
            .prepare(`INSERT INTO playlist_tracks (playlist_id, track_hash, position) VALUES (?, ?, ?)`)
            .run(id, hash, Number(next.pos));

        const detail = this.getPlaylistDetail(id);
        if (!detail) {
            throw new Error(`Playlist ${id} not found after add`);
        }
        return detail;
    }

    /** 移除曲目并前移后续 position；歌单存在性由调用方先校验 */
    removeTrack(id: number, hash: string): "removed" | "not_in_playlist" {
        const row = this.db
            .prepare(`SELECT position FROM playlist_tracks WHERE playlist_id = ? AND track_hash = ?`)
            .get(id, hash) as { position: number } | undefined;
        if (!row) return "not_in_playlist";

        this.db.prepare(`DELETE FROM playlist_tracks WHERE playlist_id = ? AND track_hash = ?`).run(id, hash);
        this.db
            .prepare(`UPDATE playlist_tracks SET position = position - 1 WHERE playlist_id = ? AND position > ?`)
            .run(id, Number(row.position));
        return "removed";
    }

    /** 全量重排：hashes 必须与歌单现有曲目集合完全一致（仅顺序不同） */
    reorderTracks(id: number, hashes: string[]): PlaylistDetail | "mismatch" | undefined {
        if (!this.getPlaylist(id)) return undefined;
        const existing = this.listPlaylistTrackHashes(id);
        const sortedExisting = [...existing].sort();
        const sortedNew = [...hashes].sort();
        if (
            sortedExisting.length !== sortedNew.length ||
            sortedExisting.some((hash, i) => hash !== sortedNew[i])
        ) {
            return "mismatch";
        }

        const update = this.db.prepare(
            `UPDATE playlist_tracks SET position = ? WHERE playlist_id = ? AND track_hash = ?`
        );
        hashes.forEach((hash, index) => update.run(index + 1, id, hash));

        const detail = this.getPlaylistDetail(id);
        if (!detail) {
            throw new Error(`Playlist ${id} not found after reorder`);
        }
        return detail;
    }

    private listPlaylistIds(): number[] {
        const rows = this.db
            .prepare(`SELECT id FROM playlists ORDER BY position ASC, id ASC`)
            .all() as { id: number }[];
        return rows.map((row) => Number(row.id));
    }

    private listPlaylistTrackHashes(id: number): string[] {
        const rows = this.db
            .prepare(`SELECT track_hash FROM playlist_tracks WHERE playlist_id = ? ORDER BY position`)
            .all(id) as { track_hash: string }[];
        return rows.map((row) => row.track_hash);
    }
}
