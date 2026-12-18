import { Router } from "express";
import { createHealthRouter } from "./health.js";
import { createTrackRouter } from "./tracks.js";
import { createCoverRouter } from "./covers.js";
import type { TrackService } from "../service/tracks.js";
import type { CoverService } from "../service/covers.js";

export function createRouter(trackService: TrackService, coverService: CoverService) {
    const router = Router();
    router.use('/health', createHealthRouter());
    router.use('/tracks', createTrackRouter(trackService, coverService));
    router.use('/covers', createCoverRouter(coverService));
    return router;
}
