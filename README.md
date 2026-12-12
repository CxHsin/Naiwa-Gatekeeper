# Naiwa-Gatekeeper

第一次看到 [cat-gatekeeper](https://github.com/zokuzoku/cat-gatekeeper) 的时候我就在想：**既然有猫猫守卫，怎么能没有一个奶蛙守卫呢？**

与其被一本正经的弹窗说教，不如摸鱼超时时直接让一只占满整个屏幕的巨型奶蛙冲出来，当着你的面捧腹大笑——于是就顺手用 **Tauri v2 + Rust** 做了这个 Windows 防摸鱼小组件。平时处于自由时间不打扰，点一下「开始专注」开始计时，专注期间跑去刷视频超时就会把奶蛙招出来。

## 怎么玩

- **暗黑无边框小组件**（`344 × 436`）：首页只留专注倒计时、开始按钮和两个时长调节，关闭窗口自动缩进托盘。
- **纯透明无框霸屏**：
  - **偷瞄**：超时前最后 2 秒在右下角静音探头倒数。
  - **巨型大笑**：无黑幕、无横幅、无弹幕，一只约 `92vh` 的大奶蛙从屏幕右侧跑进正中央，站定直接开笑（121 帧高清 3D 捧腹大笑 + 原声），旁边只挂一个半透明大数字计时器。
  - **分身 & 二进宫**：大笑后赖着不走每 15 秒爆出一波满屏弹跳分身；刚退场 1 分钟内又偷看摸鱼窗口直接二进宫暴击。
  - **退场 & 欢呼**：切回工作窗口 3 秒自动委屈退场（只播一遍动画，不拖沓），也可以随时按全局快捷键（默认 `Alt+Q`，设置里可改）一键让它退场；专注倒计时走完会弹出欢呼礼花。
- **纯本地运行**：直接用 Windows 原生 API 读前台窗口标题和进程名，不联网、不上传，关键词/进程/白名单都在设置里用标签增删。

## 下载使用

直接去 [Releases](https://github.com/CxHsin/Naiwa-Gatekeeper/releases) 下载单文件 **`Naiwa-Gatekeeper.exe`**，双击就能用（依赖 Windows 自带 WebView2，无需额外装环境）。

> 关掉窗口后会藏在右下角托盘继续运行，再次双击 exe 或点托盘图标都能把它叫出来。

## 从源码构建

本地装好 [Rust](https://www.rust-lang.org/) 和 Windows C++ 生成工具后：

```powershell
cd naiwa-watch-tauri/src-tauri
cargo build --release
```

产物在 `naiwa-watch-tauri/src-tauri/target/release/Naiwa-Gatekeeper.exe`。

## 致谢

- 灵感来源：[zokuzoku/cat-gatekeeper](https://github.com/zokuzoku/cat-gatekeeper)
- 奶蛙动画与原声素材来自开源社区：[Nailong-Studio/NaiWa-Wallpaper](https://github.com/Nailong-Studio/NaiWa-Wallpaper)、[LynnShaw/naiwa-pet](https://github.com/LynnShaw/naiwa-pet)

代码采用 MIT 协议开源，纯属整活与个人学习，相关角色与音频素材版权归原作者及社区创作者所有。
