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

窗口里的正面是 `assets/nero.png`：金发辫子、绿眼睛、圣诞帽、红裙子、白袋子。侧面 `assets/nero-side.png` 和背面 `assets/nero-back.png` 只从这张图的颜色和轮廓推出来，脚的位置对齐，不是从视频里拆的帧。她绕竖直轴原地转向，不会把整张图像风车一样转过去。

Freesound 上一些节日循环是 CC BY-NC，不能放进这个公开仓库，所以没有使用。
