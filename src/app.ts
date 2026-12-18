import express from 'express';
import type { DatabaseSync } from 'node:sqlite';
import type { NextFunction, Request, Response } from 'express';
import { env } from './env.js';
import { openDatabase } from './service/db.js';
import { TrackService } from './service/tracks.js';
import { CoverService } from './service/covers.js';
import { PlaylistService } from './service/playlists.js';
import { createRouter } from './router/index.js';

export function createApp(db: DatabaseSync = openDatabase(env.DATABASE_PATH)) {
    const app = express();
    // 仅拦截 application/json 请求（PATCH/歌单等 JSON 接口），音频/封面上传的流式请求不受影响
    app.use(express.json());
    app.use((err: Error & { type?: string; statusCode?: number }, req: Request, res: Response, next: NextFunction) => {
        if (err.type === 'entity.parse.failed') {
            res.status(400).json({ error: 'request body must be valid JSON' });
            return;
        }
        if (err.type === 'entity.too.large') {
            res.status(413).json({ error: 'request body too large' });
            return;
        }
        next(err);
    });
    const trackService = new TrackService(db);
    const coverService = new CoverService(db);
    const playlistService = new PlaylistService(db);
    app.use('/api/v1', createRouter(trackService, coverService, playlistService));
    return app;
}
