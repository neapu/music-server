import {Router} from "express";
import { TrackService } from "../service/tracks";

export function createTrackRouter(trackService: TrackService) {
    const router = Router();
    router.get("/", (req, res) => {
        const tracks = trackService.listTracks();
        res.json(tracks);
    });
    router.post("/", (req, res) => {
        // Implementation for uploading a track goes here
        res.status(501).send("Not implemented");
    });
    return router;
}