# neapu-music-server API

个人音乐库服务接口文档。结构化规范见 [openapi.yaml](./openapi.yaml)，两份文档内容一致。

## 基础约定

- **Base URL**：`http://127.0.0.1:6782`（默认端口，可用 `PORT` 环境变量修改），所有路径前缀 `/api/v1`
- **内容寻址存储**：音频文件以内容 SHA-256 为名保存（无扩展名），hash 同时是曲目主键；同一文件重复上传幂等返回已有记录，存储目录不会产生重复副本
- **错误格式**：非 2xx 响应统一为 JSON `{"error": "<说明>"}`
- **时间格式**：UTC ISO 8601（如 `2026-12-17T23:16:41.436Z`）
- **歌词**：全文仅通过 `/tracks/{hash}/lyrics` 接口读写，列表与详情接口不含歌词

## 接口一览

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/v1/health` | 健康检查 |
| GET | `/api/v1/tracks` | 曲目列表 |
| POST | `/api/v1/tracks` | 上传音频（原始字节流 + query 元数据） |
| GET | `/api/v1/tracks/{hash}` | 曲目详情 |
| PATCH | `/api/v1/tracks/{hash}` | 修改曲目元数据（title / artist / album / cover_hash） |
| DELETE | `/api/v1/tracks/{hash}` | 删除曲目（含存储文件） |
| PUT | `/api/v1/tracks/{hash}/lyrics` | 上传/覆盖歌词（UTF-8 文本，上限 1 MiB） |
| GET | `/api/v1/tracks/{hash}/lyrics` | 获取歌词全文 |
| DELETE | `/api/v1/tracks/{hash}/lyrics` | 删除歌词 |
| GET | `/api/v1/tracks/{hash}/stream` | 音频流（支持 Range / HEAD） |
| POST | `/api/v1/covers` | 上传封面（原始图片字节流，上限 10 MiB） |
| GET | `/api/v1/covers/{hash}` | 下载封面（支持 Range / HEAD） |
| DELETE | `/api/v1/covers/{hash}` | 删除封面（曲目引用自动解绑） |
| POST | `/api/v1/playlists` | 创建歌单 |
| GET | `/api/v1/playlists` | 歌单列表（按 `position` 排序，含曲目数） |
| PUT | `/api/v1/playlists` | 调整歌单显示顺序（全量重排） |
| GET | `/api/v1/playlists/{id}` | 歌单详情（含按顺序排列的曲目） |
| PATCH | `/api/v1/playlists/{id}` | 歌单改名 |
| DELETE | `/api/v1/playlists/{id}` | 删除歌单（级联清关联，曲目不受影响） |
| POST | `/api/v1/playlists/{id}/tracks` | 添加曲目到歌单末尾（重复加入 409） |
| PUT | `/api/v1/playlists/{id}/tracks` | 调整顺序（全量重排） |
| DELETE | `/api/v1/playlists/{id}/tracks/{hash}` | 从歌单移除曲目（其余自动前移） |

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
    "sample_rate": 44100,
    "bits_per_sample": 16,
    "codec": "FLAC",
    "lossless": true,
    "mime_type": "audio/x-flac",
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
| sample_rate | ❌ | integer | 采样率（Hz），正整数，如 `44100`、`96000`；省略存 null |
| bits_per_sample | ❌ | integer | 采样位深（bit），正整数，如 `16`、`24`；有损格式或省略存 null |
| codec | ❌ | string | 音频编码名称，如 `FLAC`、`ALAC`、`AAC`、`MP3`（≤ 64 字符）；省略存 null |
| lossless | ❌ | boolean | 是否无损（`true` / `false` / `1` / `0`）；省略存 null |
| cover_hash | ❌ | string | 可选，上传时直接绑定已上传封面的内容 hash（须已存在，否则 400）；省略则不绑定，后续可用 PATCH 绑定 |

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

修改曲目元数据。**请求体为 JSON**，只允许修改 `title` / `artist` / `album` / `cover_hash` 四个字段；音频内容不可变，hash 与存储文件保持不变。

规则：

- 部分更新：只修改请求体中出现的字段，其余保持不变
- `title`：不可为空白
- `artist`：允许空字符串（传入值会被 trim）
- `album`：传 `null` 或空白字符串表示清空专辑
- `cover_hash`：绑定封面（须为已上传封面的 64 位 hex hash）；传 `null` 解绑；删除封面时引用自动置空
- 空 JSON 对象（无可更新字段）返回 400；未知字段被忽略
- 请求头需 `Content-Type: application/json`

```bash
# 修改标题并绑定封面
curl -X PATCH "http://127.0.0.1:6782/api/v1/tracks/<hash>" \
  -H "Content-Type: application/json" \
  -d '{"title": "New Title", "cover_hash": "<coverHash>"}'
```

**200** — 返回更新后的 `TrackInfo`。

| 状态 | 场景与示例 |
| :-: | --- |
| 200 | 修改成功，返回更新后的 `TrackInfo` |
| 400 | 空 JSON 对象：`{"error": "at least one of patch.title / patch.artist / patch.album is required"}` |
| 400 | title 空白：`{"error": "patch.title is required and must be a non-blank string"}` |
| 400 | cover_hash 指向不存在的封面：`{"error": "patch.cover_hash refers to a cover that does not exist: <hash>"}` |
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

## PUT /api/v1/tracks/{hash}/lyrics

上传/覆盖歌词。**请求体为 UTF-8 歌词文本**（如 LRC，非 multipart），按 UTF-8 解码存入曲目记录，幂等覆盖（重复上传以最后一次为准）。

- 非空、上限 **1 MiB**
- 歌词为单曲独占：随曲目删除而消失
- 响应为更新后的 `TrackInfo`（**不含歌词全文**，歌词仅通过 GET 此路径获取）

```bash
curl -X PUT "http://127.0.0.1:6782/api/v1/tracks/<hash>/lyrics" \
  -H "Content-Type: text/plain" \
  --data-binary @song.lrc
```

| 状态 | 场景与示例 |
| :-: | --- |
| 200 | 已保存，返回更新后的 `TrackInfo` |
| 400 | 空 body：`{"error": "lyrics must not be empty"}` |
| 413 | 超过 1 MiB：`{"error": "Lyrics exceed the 1MB size limit"}` |
| 404 | 曲目不存在 |

## GET /api/v1/tracks/{hash}/lyrics

获取歌词全文（`Content-Type: text/plain; charset=utf-8`）。

```bash
curl -o song.lrc "http://127.0.0.1:6782/api/v1/tracks/<hash>/lyrics"
```

| 状态 | 场景 |
| :-: | --- |
| 200 | 歌词全文 |
| 404 | 曲目不存在或未设置歌词：`{"error": "Lyrics not found"}` |

## DELETE /api/v1/tracks/{hash}/lyrics

删除歌词（清空存储，曲目记录保留）。

| 状态 | 场景 |
| :-: | --- |
| 204 | 删除成功（无响应体） |
| 404 | 曲目不存在或本来无歌词 |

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

## POST /api/v1/covers

上传封面。与音频上传同构：**请求体为原始图片字节流**（非 multipart），格式由 `Content-Type` 头声明，hash 走 URL query。服务端**边接收边计算 SHA-256** 并与 `hash` 比对，不一致丢弃数据返回 400。

- 单文件上限 **10 MiB**（`Content-Length` 预检 + 流式计数兜底）
- 同 hash 已存在时不接收请求体，幂等返回 `200` 与已有封面
- 上传后通过 `PATCH /tracks/{hash}` 的 `cover_hash` 字段绑定到曲目

**支持的图片 MIME**：`image/jpeg`、`image/png`、`image/webp`、`image/gif`、`image/bmp`、`image/avif`

```bash
hash=$(sha256sum cover.png | awk '{print $1}')
curl -X POST "http://127.0.0.1:6782/api/v1/covers?hash=$hash" \
  -H "Content-Type: image/png" \
  --data-binary @cover.png
```

**201 / 200** — `CoverInfo`：

```json
{
  "hash": "f5ef1a770fe501f22eb37b80d2da68be3600ba2500cbb10e7dfdc0279eec0688",
  "mime_type": "image/png",
  "created_at": "2026-12-18T01:15:04.749Z"
}
```

| 状态 | 场景 |
| :-: | --- |
| 201 | 上传成功 |
| 200 | 同 hash 已存在（幂等） |
| 400 | hash 与内容不符 / query.hash 缺失或非法 |
| 413 | 超过 10 MiB：`{"error": "Cover exceeds the 10MB size limit"}` |
| 415 | MIME 不在白名单 |

---

## GET /api/v1/covers/{hash}

下载封面，行为与音频流一致：流式输出、`Content-Type` 为入库时的图片 MIME、支持 `Range`（`206`）与 HEAD、自带 `Content-Length` / `ETag` / `Last-Modified`。

| 状态 | 场景 |
| :-: | --- |
| 200 / 206 | 完整 / 分段内容 |
| 400 | hash 格式非法 |
| 404 | 封面不存在，或文件丢失 |

---

## DELETE /api/v1/covers/{hash}

删除封面记录**并删除存储文件**。引用该封面的曲目的 `cover_hash` 由外键 `ON DELETE SET NULL` 自动置空。

| 状态 | 场景 |
| :-: | --- |
| 204 | 删除成功（无响应体） |
| 400 | hash 格式非法 |
| 404 | 封面不存在 |

---

## 歌单 Playlists

一首歌可以加入多个歌单；同一歌单内同一首歌不可重复。歌单记录歌曲播放顺序，支持全量重排。删除歌单只解除关联，曲目本身不受影响；删除曲目则自动从所有歌单移除。

### POST /api/v1/playlists — 创建

```bash
curl -X POST "http://127.0.0.1:6782/api/v1/playlists" \
  -H "Content-Type: application/json" \
  -d '{"name": "My Favorites"}'
```

`201` → `PlaylistInfo`（允许重名，以 id 区分）；`400` name 缺失/空白。

### GET /api/v1/playlists — 列表

`200` → `PlaylistInfo[]`（含 `position` 与 `track_count`，按 `position` 排序）。

### PUT /api/v1/playlists — 调整显示顺序（全量重排）

body `{"ids": [3, 1, 2]}`：提交全部现有歌单的 `id` 数组（正整数、无重复），服务端在事务中按数组顺序重写 `position`。

```bash
curl -X PUT "http://127.0.0.1:6782/api/v1/playlists" \
  -H "Content-Type: application/json" \
  -d '{"ids": [3, 1, 2]}'
```

`200` → 重排后的 `PlaylistInfo[]`；`400` `ids` 与现有歌单集合不一致（缺、多、重复或含非法值）。

### GET /api/v1/playlists/{id} — 详情

`200` → `PlaylistDetail`（`PlaylistInfo` + `tracks`，按播放顺序排列）；`404` 不存在。

### PATCH /api/v1/playlists/{id} — 改名

body `{"name": "..."}` → `200` 改名后的 `PlaylistInfo`；`404` 不存在。

### DELETE /api/v1/playlists/{id} — 删除

`204`（级联清除关联，曲目不受影响）；`404` 不存在。

### POST /api/v1/playlists/{id}/tracks — 添加曲目

追加到歌单**末尾**。body `{"hash": "<trackHash>"}`：

| 状态 | 场景 |
| :-: | --- |
| 201 | 已加入，返回 `PlaylistDetail` |
| 400 | hash 非法，或指向不存在的曲目 |
| 404 | 歌单不存在 |
| 409 | 该曲目已在歌单中：`{"error": "Track already in playlist"}` |

### PUT /api/v1/playlists/{id}/tracks — 调整顺序（全量重排）

body `{"hashes": ["<hash1>", "<hash2>", …]}`：提交歌单内**全部**曲目按新播放顺序排列的 hash 数组，服务端按数组顺序重写 position。

```bash
curl -X PUT "http://127.0.0.1:6782/api/v1/playlists/<id>/tracks" \
  -H "Content-Type: application/json" \
  -d '{"hashes": ["<hashC>", "<hashA>", "<hashB>"]}'
```

`200` → 重排后的 `PlaylistDetail`；`400` hashes 与歌单现有曲目集合不一致（缺、多、或含非法值）；`404` 歌单不存在。

### DELETE /api/v1/playlists/{id}/tracks/{hash} — 移除曲目

`204`（其余曲目 position 自动前移补齐）；`404` 歌单不存在（`Playlist not found`）或该曲目不在歌单中（`Track not found in playlist`）。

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
| cover_hash | string \| null | 绑定的封面 hash；PATCH 绑定/解绑，删除封面时自动置 null |
| created_at | string | 入库时间（UTC ISO 8601） |

## 数据模型 CoverInfo

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| hash | string | 封面内容 SHA-256；主键兼存储文件名 |
| mime_type | string | 上传时声明的图片 MIME |
| created_at | string | 入库时间（UTC ISO 8601） |

## 数据模型 PlaylistInfo

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| id | number | 歌单 id（自增主键） |
| name | string | 歌单名（允许重名，以 id 区分） |
| position | number | 显示顺序（从 1 开始连续编号） |
| track_count | number | 歌单内曲目数量 |
| created_at | string | 创建时间（UTC ISO 8601） |

**PlaylistDetail** = `PlaylistInfo` + `tracks: TrackInfo[]`（按播放顺序排列）。
