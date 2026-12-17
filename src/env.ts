import 'dotenv/config';
import path from 'node:path';
import os from 'node:os';

export const env = {
    PORT: Number(process.env.PORT) || 6782,
    DATABASE_PATH: process.env.DATABASE_PATH || path.join(os.homedir(), '.neapu-music', 'music.db'),
    MUSIC_STORAGE_PATH: process.env.MUSIC_STORAGE_PATH || path.join(os.homedir(), '.neapu-music', 'music')
}