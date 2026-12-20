import { DatabaseSync } from "node:sqlite"
import fs from "node:fs";
import path from "node:path";

function createTables(db: DatabaseSync) {
    db.exec(`PRAGMA foreign_keys = ON;`);

    db.exec(`
        CREATE TABLE IF NOT EXISTS covers (
            hash TEXT PRIMARY KEY,
            mime_type TEXT NOT NULL,
            created_at DATETIME NOT NULL
        )`)

    db.exec(`
        CREATE TABLE IF NOT EXISTS tracks (
            hash TEXT PRIMARY KEY,
            title TEXT NOT NULL,
            artist TEXT NOT NULL,
            album TEXT,
            duration REAL NOT NULL,
            bitrate INTEGER NOT NULL,
            sample_rate INTEGER,
            bits_per_sample INTEGER,
            codec TEXT,
            lossless INTEGER,
            mime_type TEXT NOT NULL,
            lyrics TEXT,
            cover_hash TEXT REFERENCES covers(hash) ON DELETE SET NULL,
            created_at DATETIME NOT NULL
        )
    `);

    db.exec(`
        CREATE TABLE IF NOT EXISTS playlists (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL,
            position INTEGER NOT NULL DEFAULT 0,
            created_at DATETIME NOT NULL
        )
    `);

    migratePlaylistsTable(db);

    db.exec(`
        CREATE TABLE IF NOT EXISTS playlist_tracks (
            playlist_id INTEGER NOT NULL REFERENCES playlists(id) ON DELETE CASCADE,
            track_hash TEXT NOT NULL REFERENCES tracks(hash) ON DELETE CASCADE,
            position INTEGER NOT NULL,
            PRIMARY KEY (playlist_id, track_hash)
        )
    `);
}

function migratePlaylistsTable(db: DatabaseSync) {
    const columns = db.prepare(`PRAGMA table_info(playlists)`).all() as { name: string }[];
    if (columns.some((col) => col.name === "position")) {
        return;
    }

    db.exec("BEGIN");
    try {
        db.exec(`ALTER TABLE playlists ADD COLUMN position INTEGER NOT NULL DEFAULT 0`);
        const rows = db.prepare(`SELECT id FROM playlists ORDER BY id ASC`).all() as { id: number }[];
        const update = db.prepare(`UPDATE playlists SET position = ? WHERE id = ?`);
        rows.forEach((row, index) => update.run(index + 1, row.id));
        db.exec("COMMIT");
    } catch (err) {
        db.exec("ROLLBACK");
        throw err;
    }
}

export function openDatabase(dbPath: string) {
    if (dbPath !== ':memory:') {
        fs.mkdirSync(path.dirname(path.resolve(dbPath)), { recursive: true });
    }
    const db = new DatabaseSync(dbPath);
    createTables(db);
    return db;
}