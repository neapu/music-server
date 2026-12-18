import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { Readable } from "node:stream";

export class UploadError extends Error {
    constructor(readonly statusCode: number, message: string) {
        super(message);
    }
}

export const HASH_PATTERN = /^[0-9a-f]{64}$/;

export function paramHash(req: { params: Record<string, string> }): string | undefined {
    const hash = (req.params.hash ?? "").toLowerCase();
    return HASH_PATTERN.test(hash) ? hash : undefined;
}

export interface ReceiveOptions {
    /** 客户端声称的内容 SHA-256（十六进制） */
    expectedHash: string;
    /** 内容寻址存储目录 */
    storagePath: string;
    /** 单文件大小上限（字节） */
    maxSize: number;
    /** 超限时的错误文案，如 "Track exceeds the 1GB size limit" */
    tooLargeMessage: string;
}

/**
 * 流式接收文件：边接收边计算 SHA-256 并计数，接收完毕后与 expectedHash 比对，
 * 一致则以该 hash 命名落盘（同内容已存在时复用已有文件）。
 * 任一环节失败时清理临时文件后抛出 UploadError。
 */
export function receiveHashedFile(stream: Readable, opts: ReceiveOptions): Promise<void> {
    const hash = opts.expectedHash.toLowerCase();
    fs.mkdirSync(opts.storagePath, { recursive: true });

    const tempPath = path.join(opts.storagePath, `.incoming-${Date.now()}-${randomBytes(6).toString("hex")}`);
    const sha = createHash("sha256");
    let received = 0;
    const counter = new Transform({
        transform(chunk, _encoding, callback) {
            received += chunk.length;
            sha.update(chunk);
            if (received > opts.maxSize) {
                callback(new UploadError(413, opts.tooLargeMessage));
                return;
            }
            callback(null, chunk);
        },
    });

    return (async () => {
        try {
            await pipeline(stream, counter, fs.createWriteStream(tempPath));

            const actualHash = sha.digest("hex");
            if (actualHash !== hash) {
                throw new UploadError(400, `Hash mismatch: expected ${hash}, but received ${actualHash}`);
            }

            const targetPath = path.join(opts.storagePath, hash);
            if (fs.existsSync(targetPath)) {
                // 同内容文件已存在（如入库失败留下的孤儿文件），直接复用
                fs.rmSync(tempPath, { force: true });
            } else {
                try {
                    fs.renameSync(tempPath, targetPath);
                } catch {
                    // Windows 上 rename 不覆盖已存在文件；并发上传同一 hash 时复用先到者
                    fs.rmSync(tempPath, { force: true });
                }
            }
        } finally {
            fs.rmSync(tempPath, { force: true });
        }
    })();
}
