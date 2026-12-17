import { Router } from "express";
import { createHealthRouter } from "./health.js";
import { createTrackRouter } from "./tracks.js";
import type { TrackService } from "../service/tracks.js";

export function createRouter(trackService: TrackService) {
    const router = Router();
    router.use('/health', createHealthRouter());
    router.use('/tracks', createTrackRouter(trackService));
    return router;
}
