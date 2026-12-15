# 素材说明

## 默认音乐

- 名称：Happy Loop
- 作者：wipics
- 来源：<https://opengameart.org/content/happy-loop>
- 文件：`assets/happy-loop.mp3`
- 许可：[CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/)（页面同时标明 Public Domain）

桌宠循环播放这段音乐，并把 `playbackRate` 锁在转速上（约 0.35 倍到 8 倍）。

如果这个文件无法播放，会退回一段写在 `renderer.js` 里的原创短旋律，同样跟着转速变快。

## 画面

窗口按六步原地转一圈，每步时间相同：正面、左侧面、后侧、背面，再从另一侧转回正面。用到的图是 `assets/nero-front.png`、`assets/nero-side.png`、`assets/nero-back-quarter.png`、`assets/nero-back.png`。另一侧是后侧和侧面的水平翻转。这些图按使用者的参考图生成，没有使用视频里的帧。

Freesound 上一些节日循环是 CC BY-NC，不能放进这个公开仓库，所以没有使用。
