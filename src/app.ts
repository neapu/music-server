import express from 'express';
import type { DatabaseSync } from 'node:sqlite';
import { env } from './env.js';
import { openDatabase } from './service/db.js';
import { TrackService } from './service/tracks.js';
import { createRouter } from './router/index.js';

export function createApp(db: DatabaseSync = openDatabase(env.DATABASE_PATH)) {
    const app = express();
    app.use('/api/v1', createRouter(new TrackService(db)));
    return app;
}
