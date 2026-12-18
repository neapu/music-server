# music-server

个人音乐库后端服务，接口文档见 [docs/API.md](./docs/API.md)。

## 生产部署（Linux / systemd 用户级服务）

运行部署脚本即可完成编译、安装到 `~/.neapu-music/server`、配置用户级 `systemd` 服务及开机自启（含 `loginctl enable-linger`）：

```bash
./scripts/deploy.sh
# 或
yarn deploy
```

脚本会保留 `~/.neapu-music/server` 中已有的数据与配置（`music.db`、`music/`、`.env`），仅更新程序产物与生产依赖并重启服务。

### 可选配置

可在 `~/.neapu-music/server/.env` 中自定义运行环境变量（修改后重启服务生效）：

```env
PORT=6782
# DATABASE_PATH=/path/to/music.db
# MUSIC_STORAGE_PATH=/path/to/music
```

### 常用服务管理命令

```bash
systemctl --user status neapu-music-server     # 查看状态
journalctl --user -u neapu-music-server -f     # 查看实时日志
systemctl --user restart neapu-music-server    # 重启服务
systemctl --user stop neapu-music-server       # 停止服务
```
