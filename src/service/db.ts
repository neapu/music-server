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
            mime_type TEXT NOT NULL,
            lyrics TEXT,
            cover_hash TEXT REFERENCES covers(hash) ON DELETE SET NULL,
            created_at DATETIME NOT NULL
        )
    `);
}

export function openDatabase(dbPath: string) {
    if (dbPath !== ':memory:') {
        fs.mkdirSync(path.dirname(path.resolve(dbPath)), { recursive: true });
    }
    const db = new DatabaseSync(dbPath);
    createTables(db);
    return db;
}