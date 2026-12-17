import { Router } from "express";
import { healthMsg } from "../server/health.js";

export function createHealthRouter() {
    const router = Router();
    router.get('/', (_req, res) => {
        res.json(healthMsg());
    });
    return router;
}