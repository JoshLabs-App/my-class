# Tingdao 听到

A sermon listening app: web player, native iOS/Android/desktop shells, and Cloudflare sync/library workers.

讲道聆听应用：Web 播放器、iOS/Android/桌面原生壳、Cloudflare 同步与资源库 Worker。

> This is the **main repository** for this project (migrated 2026-12-27
> from the former private repo, now frozen as the private archive
> `my-class-old`). It contains **code and empty content structure only**:
> the sermon catalog, transcripts, audio, course content and internal docs are excluded and kept private.
> Live site: https://td.askbible.me — deployment is unchanged (maintainer
> publishes from Mac; this repo does not auto-deploy).
>
> 本仓为本项目的**主仓**（2026-12-27 自原私有仓迁移，原仓已冻结为
> 私有归档 `my-class-old`）。本仓**只含代码与空内容结构**：
> 讲道目录、文字稿、音频、课程内容与内部文档已排除并保留私有。
> 线上站点：https://td.askbible.me；部署路线不变（维护者 Mac 直传，
> 本仓不自动部署）。

## Run / 运行

Web build: `npm install && node scripts/build.mjs` with your own catalog data under `public/data/` (empty here). Workers under `workers/` need your own `wrangler` config and D1/R2 bindings. iOS: `ios/project.yml` (XcodeGen); Android: `android/`; desktop shells under `desktop/`. Generated worker data files are empty stubs; regenerate them with `scripts/library/` from your own catalog.

Web 构建：自备 `public/data/` 目录数据（此处为空）后 `npm install && node scripts/build.mjs`。`workers/` 下 Worker 需自备 `wrangler` 配置与 D1/R2 绑定。iOS：`ios/project.yml`（XcodeGen）；Android：`android/`；桌面壳在 `desktop/`。Worker 生成数据文件为空桩，需用 `scripts/library/` 从你自己的目录重新生成。

## Content & copyright / 内容与版权

**No sermon catalog, transcripts, audio or course content is included.** All sermon recordings, transcripts and course materials belong to their respective speakers/publishers and are excluded. Only the player, shells, workers and empty data structure are open-sourced. Supply your own catalog data at runtime.

**本仓不含讲道目录、转录、音频与课程内容。**全部讲道录音、转录与课程材料版权归各自讲员/出版方，已排除。开源的只是播放器、原生壳、Worker 与空数据结构；运行时请提供你自己的目录数据。

## License / 许可证

Code is licensed under **AGPL-3.0** — see [LICENSE](LICENSE).
代码以 **AGPL-3.0** 许可证发布，见 [LICENSE](LICENSE)。

## Trademark / 商标

The project name, logos and brand artwork are trademarks of JoshLabs and are
**not** licensed under AGPL-3.0. Forks must use a different name and branding.
项目名称、标志与品牌美术为 JoshLabs 商标，**不在** AGPL-3.0 授权范围内；派生项目须改用其他名称与品牌。

## Contributing / Security

See [CONTRIBUTING.md](CONTRIBUTING.md) and [SECURITY.md](SECURITY.md).
