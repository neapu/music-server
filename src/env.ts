import 'dotenv/config';
import path from 'node:path';
import os from 'node:os';

// 开发环境数据放项目目录，生产环境（NODE_ENV=production）放用户目录
const dataDir = process.env.NODE_ENV === 'production'
    ? path.join(os.homedir(), '.neapu-music', 'server')
    : path.resolve('.data');

export const env = {
    PORT: Number(process.env.PORT) || 6782,
    DATABASE_PATH: process.env.DATABASE_PATH || path.join(dataDir, 'music.db'),
    MUSIC_STORAGE_PATH: process.env.MUSIC_STORAGE_PATH || path.join(dataDir, 'music'),
}
