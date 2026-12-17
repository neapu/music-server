import express from 'express';
import { createRouter } from './router/index.js';

export function createApp() {
    const app = express();
    app.use('/api/v1', createRouter());
    return app;
}