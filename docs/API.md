# neapu-music-server API

个人音乐库服务接口文档。结构化规范见 [openapi.yaml](./openapi.yaml)，两份文档内容一致。

## 基础约定

- **Base URL**：`http://127.0.0.1:6782`（默认端口，可用 `PORT` 环境变量修改），所有路径前缀 `/api/v1`
- **内容寻址存储**：音频文件以内容 SHA-256 为名保存（无扩展名），hash 同时是曲目主键；同一文件重复上传幂等返回已有记录，存储目录不会产生重复副本
- **错误格式**：非 2xx 响应统一为 JSON `{"error": "<说明>"}`
- **时间格式**：UTC ISO 8601（如 `2026-12-17T23:16:41.436Z`）

## 接口一览

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/v1/health` | 健康检查 |
| GET | `/api/v1/tracks` | 曲目列表 |
| POST | `/api/v1/tracks` | 上传音频（原始字节流 + query 元数据） |
| GET | `/api/v1/tracks/{hash}` | 曲目详情 |
| PATCH | `/api/v1/tracks/{hash}` | 修改曲目元数据（title / artist / album） |
| DELETE | `/api/v1/tracks/{hash}` | 删除曲目（含存储文件） |
| GET | `/api/v1/tracks/{hash}/stream` | 音频流（支持 Range / HEAD） |

---

## GET /api/v1/health

服务运行状态。

```bash
curl http://127.0.0.1:6782/api/v1/health
```

```json
{ "status": "ok", "uptime": 5.675, "timestamp": "2026-12-17T21:39:08.242Z" }
```

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| status | string | 恒为 `"ok"` |
| uptime | number | 进程已运行秒数 |
| timestamp | string | 当前时间（UTC） |

---

## GET /api/v1/tracks

返回全部曲目，按入库顺序。

```bash
curl http://127.0.0.1:6782/api/v1/tracks
```

**200** — `TrackInfo[]`：

```json
[
  {
    "hash": "5d9ed1157720bec2049c856566a8f4908da5cd7264b7c973206a707ede980abb",
    "title": "Test Song",
    "artist": "Tester",
    "album": null,
    "duration": 300,
    "bitrate": 998,
    "mime_type": "audio/x-flac",
    "lyrics": null,
    "cover_hash": null,
    "created_at": "2026-12-17T23:16:41.436Z"
  }
]
```

---

## POST /api/v1/tracks

上传音频。**请求体是原始音频字节流**（不是 multipart/form-data），格式由 `Content-Type` 头声明，元数据全部走 URL query。

服务端**边接收边计算 SHA-256**，接收完毕后与 `hash` 参数比对：

- 一致 → 以 hash 命名落盘、入库，返回 `201`
- 不一致 → 丢弃数据返回 `400`，存储目录不留任何残留

限制与幂等：

- 单文件上限 **1 GiB**：`Content-Length` 预检（直接拒收）+ 流式计数兜底（收满即中止）
- 同 hash 记录已存在时**不接收请求体**，直接返回 `200` 与已有记录（重传安全）

**Query 参数**

| 参数 | 必填 | 类型 | 说明 |
| --- | :-: | --- | --- |
| hash | ✅ | string | 客户端预计算的文件 SHA-256，64 位十六进制（大小写均可） |
| title | ✅ | string | 曲目标题，不可为空白 |
| artist | ❌ | string | 艺术家；可省略或传空，存空字符串 |
| album | ❌ | string | 专辑；可省略，存 null |
| duration | ✅ | number | 时长（秒），非负 |
| bitrate | ✅ | number | 比特率（kbps），非负 |

**请求示例**

```bash
# POSIX（Git Bash / Linux / macOS）
hash=$(sha256sum song.mp3 | awk '{print $1}')
curl -X POST "http://127.0.0.1:6782/api/v1/tracks?hash=$hash&title=Song&artist=Artist&duration=210.5&bitrate=320" \
  -H "Content-Type: audio/mpeg" \
  --data-binary @song.mp3
```

```powershell
# Windows PowerShell
$hash = (Get-FileHash -Algorithm SHA256 .\song.mp3).Hash.ToLower()
curl.exe -X POST "http://127.0.0.1:6782/api/v1/tracks?hash=$hash&title=Song&artist=Artist&duration=210.5&bitrate=320" -H "Content-Type: audio/mpeg" --data-binary "@song.mp3"
```

**支持的 MIME（`Content-Type`，取分号前部分，大小写不敏感）**

| 格式 | MIME |
| --- | --- |
| MP3 | `audio/mpeg`、`audio/mp3` |
| FLAC | `audio/flac`、`audio/x-flac` |
| M4A / MP4 音频 | `audio/mp4`、`audio/m4a`、`audio/x-m4a` |
| AAC | `audio/aac` |
| OGG | `audio/ogg`、`application/ogg`、`audio/vorbis`、`audio/opus` |
| WAV | `audio/wav`、`audio/x-wav`、`audio/wave`、`audio/vnd.wave` |
| WMA | `audio/x-ms-wma` |
| APE | `audio/x-ape` |
| AIFF | `audio/aiff`、`audio/x-aiff` |
| WebM | `audio/webm` |

**响应**

| 状态 | 场景 | Body |
| :-: | --- | --- |
| 201 | 新上传成功 | `TrackInfo` |
| 200 | 同 hash 已存在（幂等） | 已有 `TrackInfo`（内容与 201 相同结构） |
| 400 | hash 与实际内容不符；或 query 参数缺失/非法 | `{"error": "Hash mismatch: expected <期望>, but received <实际>"}` 等 |
| 413 | 超过 1 GiB | `{"error": "Track exceeds the 1GB size limit"}` |
| 415 | `Content-Type` 缺失或不在上表 | `{"error": "Unsupported media type: <mime>"}` |

---

## GET /api/v1/tracks/{hash}

单曲详情。

| 参数 | 位置 | 说明 |
| --- | :-: | --- |
| hash | path | 64 位十六进制 SHA-256 |

```bash
curl http://127.0.0.1:6782/api/v1/tracks/5d9ed1157720bec2049c856566a8f4908da5cd7264b7c973206a707ede980abb
```

| 状态 | 场景 |
| :-: | --- |
| 200 | 返回 `TrackInfo`（结构同上） |
| 400 | hash 格式非法：`{"error": "hash must be a sha-256 hex digest (64 hex chars)"}` |
| 404 | 不存在：`{"error": "Track not found"}` |

---

## PATCH /api/v1/tracks/{hash}

修改曲目元数据。**请求体为 JSON**，只允许修改 `title` / `artist` / `album` 三个字段；音频内容不可变，hash 与存储文件保持不变。

规则：

- 部分更新：只修改请求体中出现的字段，其余保持不变
- `title`：不可为空白
- `artist`：允许空字符串（传入值会被 trim）
- `album`：传 `null` 或空白字符串表示清空专辑
- 空 JSON 对象（无可更新字段）返回 400；未知字段被忽略
- 请求头需 `Content-Type: application/json`

```bash
curl -X PATCH "http://127.0.0.1:6782/api/v1/tracks/<hash>" \
  -H "Content-Type: application/json" \
  -d '{"title": "New Title", "artist": "Someone", "album": null}'
```

**200** — 返回更新后的 `TrackInfo`。

| 状态 | 场景与示例 |
| :-: | --- |
| 200 | 修改成功，返回更新后的 `TrackInfo` |
| 400 | 空 JSON 对象：`{"error": "at least one of patch.title / patch.artist / patch.album is required"}` |
| 400 | title 空白：`{"error": "patch.title is required and must be a non-blank string"}` |
| 400 | 畸形 JSON：`{"error": "request body must be valid JSON"}` |
| 404 | 曲目不存在：`{"error": "Track not found"}` |

---

## DELETE /api/v1/tracks/{hash}

删除曲目。**同时删除对应的存储文件**（hash 为主键，一条记录独占一个文件）。已删除的 hash 可重新上传同一文件，视为新曲目返回 `201`。

```bash
curl -X DELETE "http://127.0.0.1:6782/api/v1/tracks/<hash>"
```

| 状态 | 场景 |
| :-: | --- |
| 204 | 删除成功（无响应体） |
| 400 | hash 格式非法 |
| 404 | 曲目不存在 |

---

## GET /api/v1/tracks/{hash}/stream

音频文件本体，服务端以流方式输出（不整载内存），供播放器边下边播。

特性：

- `Content-Type` 为该曲目入库时的 MIME（文件按内容寻址存储、无扩展名，无法按扩展名推断）
- 支持 `Range: bytes=…` 分段请求 → `206` + `Content-Range`，可用于拖动进度
- 响应头自带 `Content-Length`、`Accept-Ranges: bytes`、`ETag`、`Last-Modified`
- HEAD 请求等价生效（仅响应头，无 body）

```bash
# 完整下载
curl -o out.flac "http://127.0.0.1:6782/api/v1/tracks/<hash>/stream"

# 取前 100 字节
curl -H "Range: bytes=0-99" -D - -o part.bin "http://127.0.0.1:6782/api/v1/tracks/<hash>/stream"
# HTTP/1.1 206 Partial Content
# Content-Range: bytes 0-99/10000
# Content-Length: 100
```

| 状态 | 场景 |
| :-: | --- |
| 200 | 完整音频流 |
| 206 | Range 分段 |
| 400 | hash 格式非法 |
| 404 | 曲目不存在，或记录存在但存储文件丢失 |

---

## 数据模型 TrackInfo

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| hash | string | 内容 SHA-256；主键兼存储文件名 |
| title | string | 标题 |
| artist | string | 艺术家，可为 `""` |
| album | string \| null | 专辑 |
| duration | number | 时长（秒） |
| bitrate | number | 比特率（kbps） |
| mime_type | string | 上传时声明的 MIME |
| lyrics | string \| null | 预留字段，当前接口无写入入口，恒为 null |
| cover_hash | string \| null | 预留字段，指向 covers 表封面的内容哈希，恒为 null |
| created_at | string | 入库时间（UTC ISO 8601） |
