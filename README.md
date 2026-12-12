# Naiwa-Gatekeeper

极简防摸鱼 Windows 桌面小组件（基于 **Tauri v2 + Rust + WebView2**），设计灵感来自于 [zokuzoku/cat-gatekeeper](https://github.com/zokuzoku/cat-gatekeeper)：专注期间本地监测前台窗口，一旦刷视频或逛摸鱼站点超过设定时间，就会在纯透明桌面上召唤巨型奶蛙入场捧腹大笑提醒你回归专注。

## 功能特点

- **暗黑无边框极简小组件**（`344 × 436`）：默认处于自由时间不打扰，点击「开始专注」启动倒计时监督；也支持在设置中开启「全天监控」。
- **极简无框透明动画（60 FPS GPU 渲染）**：
  - **2 秒静音偷瞄**：超时前最后 2 秒在右下角悄悄探头 + 极简倒计时胶囊。
  - **巨型奶蛙霸屏大笑**：完全透明背景（无横幅、无弹幕），约 `92vh` 巨型奶蛙从右侧 1.2 秒奔跑入场，站定后切换 121 帧高清 3D 捧腹大笑并同步播放爆笑原声，配极简半透明大号数字计时器。
  - **四边弹跳分身 & 二进宫暴击**：超时后继续赖着不走每 15 秒升级逼近并爆出满屏弹跳分身；退场后 60 秒内再次摸鱼直接触发二进宫暴击。
  - **一遍委屈退场 & 专注欢呼**：切回工作窗口保持 3 秒自动退场，或随时按全局快捷键（默认 `Alt+Q`，支持自定义录制）触发 0.8 秒委屈退场；专注倒计时完成弹出欢呼礼花。
- **零联网、纯本地单文件**：通过 Windows 原生 Win32 API 实时判断前台窗口标题与进程名，支持关键词 / 进程名 / 白名单胶囊标签管理与单实例托盘唤醒。

## 快速使用

1. 前往 [Releases](https://github.com/CxHsin/Naiwa-Gatekeeper/releases) 下载单文件 **`Naiwa-Gatekeeper.exe`**，双击即可运行（无需安装任何运行时，依赖系统内置 WebView2）。
2. 关闭窗口自动缩至右下角系统托盘；再次双击 exe 或点击托盘图标即可呼出。

## 从源码构建

需要已安装 [Rust](https://www.rust-lang.org/) 工具链与 Visual Studio C++ 生成工具（Windows）：

```powershell
cd naiwa-watch-tauri/src-tauri
cargo build --release
```

编译产物位于 `naiwa-watch-tauri/src-tauri/target/release/Naiwa-Gatekeeper.exe`。

## 致谢与素材声明

- 灵感与极简霸屏交互参考：[zokuzoku/cat-gatekeeper](https://github.com/zokuzoku/cat-gatekeeper)
- 奶蛙动作序列与原声素材来源于开源社区：[Nailong-Studio/NaiWa-Wallpaper](https://github.com/Nailong-Studio/NaiWa-Wallpaper)、[LynnShaw/naiwa-pet](https://github.com/LynnShaw/naiwa-pet)

> 本项目代码采用 MIT 协议开源，仅作个人学习与趣味娱乐用途；相关奶蛙视觉与音频素材版权归原作者及社区创作者所有。
