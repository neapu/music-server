import { Router } from "express";
import { createHealthRouter } from "./health.js";
import { createTrackRouter } from "./tracks.js";
import { createCoverRouter } from "./covers.js";
import { createPlaylistRouter } from "./playlists.js";
import type { TrackService } from "../service/tracks.js";
import type { CoverService } from "../service/covers.js";
import type { PlaylistService } from "../service/playlists.js";

export function createRouter(trackService: TrackService, coverService: CoverService, playlistService: PlaylistService) {
    const router = Router();
    router.use('/health', createHealthRouter());
    router.use('/tracks', createTrackRouter(trackService, coverService));
    router.use('/covers', createCoverRouter(coverService));
    router.use('/playlists', createPlaylistRouter(playlistService, trackService));
    return router;
}
