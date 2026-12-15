# 素材说明

## 默认音乐

- 文件：`assets/padoru-audio.mp3`
- 来源：使用者提供的素材包，按原文件引用
- 播放：循环，默认音量 0.5，`playbackRate` 锁在转速上（约 0.35 倍到 8 倍）

如果这个文件无法播放，会退回一段写在 `renderer.js` 里的原创短旋律，同样跟着转速变快。

## 画面

转圈是 `assets/frames/frame-0.png` 到 `frame-3.png`，顺序即播放顺序，每帧 100ms，一圈 0.4 秒。动作序列在 `assets/actions/`，使用 PNG 逐帧，不使用 GIF。素材按原样复制，没有重裁、描边、重排或重画。仓库里不再保留生成或重画的精灵图。

本包没有 Saber Alter 彩蛋。

Freesound 上一些节日循环是 CC BY-NC，不能放进这个公开仓库，所以没有使用。
