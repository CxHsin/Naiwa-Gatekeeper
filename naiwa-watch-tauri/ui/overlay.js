(() => {
  const { invoke } = window.__TAURI__.core;
  const { listen } = window.__TAURI__.event;

  const canvas = document.getElementById("stage");
  const ctx = canvas.getContext("2d");
  const bigTimer = document.getElementById("bigTimer");
  const cornerPill = document.getElementById("cornerPill");

  const ENTRY_RUN_DURATION = 1.2; // 1.2s 右侧奔跑入场 -> 站定瞬间捧腹大笑 + 拉响原声
  const RETREAT_FRAMES_FPS = 10.0; // 8 帧只播一遍 = 0.80s 干脆退场

  // ============== Web Audio 零延迟音效引擎（仅大笑与专注完成发声，偷瞄彻底静音） ==============
  class AudioEngine {
    constructor() {
      this.ctx = null;
      this.gain = null;
      this.buffers = {};
      this.currentSource = null;
      this.currentKey = null;
      this.enabled = true;
      this.volume = 0.85;
      this._preloadAll();
    }

    _ensureCtx() {
      if (!this.ctx) {
        const AC = window.AudioContext || window.webkitAudioContext;
        this.ctx = new AC();
        this.gain = this.ctx.createGain();
        this.gain.gain.value = this.volume;
        this.gain.connect(this.ctx.destination);
      }
      if (this.ctx.state === "suspended") {
        this.ctx.resume().catch(() => {});
      }
    }

    async _preloadAll() {
      try {
        const resp = await fetch("assets/sounds/laugh.wav");
        const arr = await resp.arrayBuffer();
        this._ensureCtx();
        this.buffers.laugh = await this.ctx.decodeAudioData(arr);
      } catch (e) {
        console.warn("Audio load failed:", e);
      }
    }

    setConfig(enabled, volume) {
      this.enabled = enabled;
      this.volume = Math.max(0, Math.min(1, volume));
      if (this.gain) {
        this.gain.gain.setTargetAtTime(this.volume, this.ctx.currentTime, 0.02);
      }
      if (!enabled) this.stop();
    }

    stop() {
      if (this.currentSource) {
        try { this.currentSource.stop(); } catch (_) {}
        try { this.currentSource.disconnect(); } catch (_) {}
        this.currentSource = null;
        this.currentKey = null;
      }
    }

    play(key, loop = false) {
      if (!this.enabled) return;
      if (loop && this.currentKey === key && this.currentSource) return;
      this.stop();
      this._ensureCtx();
      const buf = this.buffers[key];
      if (!buf) return;
      const src = this.ctx.createBufferSource();
      src.buffer = buf;
      src.loop = loop;
      src.connect(this.gain);
      src.start(0);
      this.currentSource = src;
      this.currentKey = key;
      src.onended = () => {
        if (this.currentSource === src) {
          this.currentSource = null;
          this.currentKey = null;
        }
      };
    }
  }

  const audio = new AudioEngine();

  // ============== 预加载正版奶蛙帧序列 ==============
  const pad = (n, len) => String(n).padStart(len, "0");
  function loadSeq(paths) {
    return paths.map((src) => {
      const img = new Image();
      img.src = src;
      return img;
    });
  }

  const clips = {
    peek: loadSeq(Array.from({ length: 6 }, (_, i) => `assets/actions/peek/${pad(i + 1, 2)}.png`)),
    charge: loadSeq(Array.from({ length: 8 }, (_, i) => `assets/actions/charge/${pad(i + 1, 2)}.png`)),
    laugh: loadSeq(Array.from({ length: 121 }, (_, i) => `assets/actions/laugh_hd/${pad(i + 1, 3)}.webp`)),
    run: loadSeq(Array.from({ length: 8 }, (_, i) => `assets/actions/run/${pad(i + 1, 2)}.png`)),
    hover: loadSeq(["assets/actions/hover_laugh/01.gif"]),
    retreat: loadSeq(Array.from({ length: 8 }, (_, i) => `assets/actions/retreat/${pad(i + 1, 2)}.png`)),
    praise: loadSeq([
      "assets/actions/praise/01_cheer.png",
      "assets/actions/praise/02_jump.png",
    ]),
    wave: loadSeq(Array.from({ length: 4 }, (_, i) => `assets/actions/wave/${pad(i + 1, 2)}.png`)),
  };

  function getLoopFrame(arr, elapsedSec, fps) {
    if (!arr || arr.length === 0) return null;
    const idx = Math.floor(Math.max(0, elapsedSec * fps)) % arr.length;
    const img = arr[idx];
    return img && img.complete && img.naturalWidth > 0 ? img : null;
  }

  function getOnceFrame(arr, elapsedSec, fps) {
    if (!arr || arr.length === 0) return null;
    const idx = Math.min(arr.length - 1, Math.floor(Math.max(0, elapsedSec * fps)));
    const img = arr[idx];
    return img && img.complete && img.naturalWidth > 0 ? img : null;
  }

  const clamp01 = (v) => Math.max(0, Math.min(1, v));
  const easeOutCubic = (t) => 1 - Math.pow(1 - clamp01(t), 3);
  const easeInCubic = (t) => Math.pow(clamp01(t), 3);
  const easeOutBack = (t) => {
    const x = clamp01(t);
    const c1 = 1.70158;
    const c3 = c1 + 1;
    return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2);
  };

  function fmtClock(sec) {
    const s = Math.max(0, Math.floor(sec));
    const m = Math.floor(s / 60);
    const r = s % 60;
    return `${m}:${String(r).padStart(2, "0")}`;
  }

  // ============== 画布尺寸 ==============
  let W = window.innerWidth;
  let H = window.innerHeight;
  let dpr = window.devicePixelRatio || 1;

  function resize() {
    W = window.innerWidth;
    H = window.innerHeight;
    dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  window.addEventListener("resize", resize);
  resize();

  // ============== 覆盖层状态 ==============
  let state = {
    mode: "idle", // "idle" | "peek" | "laugh" | "retreat" | "praise"
    startTs: 0,
    phase: 0,
    durationBase: 15,
    durationSyncTs: 0,
    remaining: 4,
    charging: false,
    peekSlide: 0,
    peekExiting: false,
    laughAudioStarted: false,
    escalationLevel: 0,
    currentScale: 1.0,
    isRelapse: false,
    praiseDuration: 3.8,
    soundEnabled: true,
    volume: 0.85,
    clones: [],
    confetti: [],
    previewTimers: [],
  };

  let rafId = null;

  function clearPreviewTimers() {
    for (const id of state.previewTimers) clearTimeout(id);
    state.previewTimers = [];
  }

  function startLoop() {
    if (rafId === null) {
      rafId = requestAnimationFrame(renderFrame);
    }
  }

  function finishToIdle() {
    state.mode = "idle";
    state.clones = [];
    state.confetti = [];
    state.laughAudioStarted = false;
    bigTimer.className = "";
    cornerPill.className = "";
    audio.stop();
    ctx.clearRect(0, 0, W, H);
    if (rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    invoke("hide_overlay_window").catch(() => {});
  }

  function spawnClonesBurst(count) {
    const cx = W * 0.5;
    const cy = H * 0.52;
    for (let i = 0; i < count; i++) {
      if (state.clones.length >= 18) break;
      const ang = Math.random() * Math.PI * 2;
      const spd = 4.2 + Math.random() * 5.8;
      const kind = i % 2 === 0 ? "run" : "hover";
      const size = 125 + Math.random() * 75;
      state.clones.push({
        kind,
        x: cx - size / 2 + (Math.random() - 0.5) * 90,
        y: cy - size / 2 + (Math.random() - 0.5) * 70,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd * (kind === "run" ? 0.55 : 0.92),
        size,
        angle: 0,
        vAngle: kind === "run" ? 0 : (Math.random() - 0.5) * 8,
        offset: Math.random() * 3,
      });
    }
  }

  function spawnConfetti() {
    const palette = ["#FFD93D", "#FF6B6B", "#4ECDC4", "#55EFC4", "#A29BFE", "#FF9F43"];
    state.confetti = [];
    const cx = W - 150;
    const cy = H - 140;
    for (let i = 0; i < 32; i++) {
      const ang = -Math.PI * (0.12 + Math.random() * 0.76);
      const spd = 3.2 + Math.random() * 6.8;
      state.confetti.push({
        x: cx + (Math.random() - 0.5) * 44,
        y: cy + (Math.random() - 0.5) * 26,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd - 1.8,
        size: 5 + Math.random() * 6,
        rot: Math.random() * Math.PI,
        vRot: (Math.random() - 0.5) * 0.24,
        color: palette[Math.floor(Math.random() * palette.length)],
      });
    }
  }

  // ============== 接收 Rust 指令 ==============
  listen("overlay-command", ({ payload }) => {
    state.soundEnabled = payload.sound_enabled;
    state.volume = payload.volume;
    audio.setConfig(state.soundEnabled, state.volume);

    const now = performance.now() / 1000;

    switch (payload.cmd) {
      case "sync_config":
        if (state.soundEnabled && state.mode === "laugh" && state.laughAudioStarted) {
          audio.play("laugh", true);
        }
        break;

      case "stop_all":
        clearPreviewTimers();
        finishToIdle();
        break;

      case "peek": {
        // 偷瞄全程彻底静音！仅在超时前最后 2 秒探出蓄力
        const entering = state.mode !== "peek";
        state.mode = "peek";
        state.remaining = payload.remaining;
        state.charging = payload.remaining <= 1.2;
        state.peekExiting = false;
        bigTimer.className = "";
        cornerPill.textContent = fmtClock(Math.ceil(state.remaining));
        cornerPill.className = state.charging ? "show urgent" : "show";
        if (entering) {
          state.startTs = now;
          state.peekSlide = 0;
        }
        startLoop();
        break;
      }

      case "preview_peek": {
        clearPreviewTimers();
        state.mode = "peek";
        state.remaining = 2;
        state.charging = false;
        state.peekExiting = false;
        state.startTs = now;
        state.peekSlide = 0;
        bigTimer.className = "";
        cornerPill.textContent = "0:02";
        cornerPill.className = "show";
        startLoop();

        state.previewTimers.push(setTimeout(() => {
          if (state.mode === "peek") {
            state.remaining = 1;
            state.charging = true;
            cornerPill.textContent = "0:01";
            cornerPill.className = "show urgent";
          }
        }, 900));
        state.previewTimers.push(setTimeout(() => {
          if (state.mode === "peek") state.peekExiting = true;
        }, 1850));
        break;
      }

      case "hide_peek":
        if (state.mode === "peek") state.peekExiting = true;
        break;

      case "laugh": {
        clearPreviewTimers();
        const first = state.mode !== "laugh";
        state.durationBase = payload.duration || 15;
        state.durationSyncTs = now;
        state.isRelapse = !!payload.is_relapse;

        if (first) {
          state.mode = "laugh";
          state.startTs = now;
          state.laughAudioStarted = false;
          state.currentScale = 1.0;
          state.clones = [];
          cornerPill.className = "";
          bigTimer.textContent = fmtClock(state.durationBase);
          bigTimer.className = state.isRelapse ? "show relapse" : "show";
        }

        const newLevel = payload.escalation_level || 0;
        if (newLevel > state.escalationLevel || (first && newLevel > 0)) {
          const diff = first ? newLevel : Math.max(1, newLevel - state.escalationLevel);
          spawnClonesBurst(diff * 4);
        }
        state.escalationLevel = newLevel;
        startLoop();
        break;
      }

      case "retreat": {
        clearPreviewTimers();
        audio.stop();
        bigTimer.className = "";
        cornerPill.className = "";
        if (state.mode !== "laugh") {
          finishToIdle();
          break;
        }
        state.mode = "retreat";
        state.startTs = now;
        // 分身四散飞出屏幕
        for (const c of state.clones) {
          const dx = c.x - W / 2;
          const dy = c.y - H / 2;
          const norm = Math.max(1, Math.hypot(dx, dy));
          c.vx = (dx / norm) * 20;
          c.vy = (dy / norm) * 20;
        }
        startLoop();
        break;
      }

      case "praise": {
        clearPreviewTimers();
        state.mode = "praise";
        state.startTs = now;
        state.praiseDuration = 3.8;
        bigTimer.className = "";
        cornerPill.textContent = payload.message || "专注完成";
        cornerPill.className = "show";
        spawnConfetti();
        startLoop();
        break;
      }
    }
  });

  // ============== 60 FPS GPU 主渲染循环 ==============
  function renderFrame(tsMs) {
    const now = tsMs / 1000;
    const elapsed = Math.max(0, now - state.startTs);
    state.phase += 0.08;
    ctx.clearRect(0, 0, W, H);

    if (state.mode === "peek") {
      renderPeek(elapsed);
    } else if (state.mode === "laugh") {
      renderLaugh(elapsed, now);
    } else if (state.mode === "retreat") {
      renderRetreat(elapsed, now);
    } else if (state.mode === "praise") {
      renderPraise(elapsed);
    } else {
      rafId = null;
      return;
    }

    if (state.mode !== "idle") {
      rafId = requestAnimationFrame(renderFrame);
    }
  }

  function renderPeek(elapsed) {
    if (state.peekExiting) {
      state.peekSlide = Math.max(0, state.peekSlide - 0.14);
      if (state.peekSlide <= 0.01) {
        finishToIdle();
        return;
      }
    } else {
      state.peekSlide = Math.min(1, state.peekSlide + 0.13);
    }

    const ease = easeOutCubic(state.peekSlide);
    const tremorX = state.charging ? Math.sin(state.phase * 10) * 4 : 0;
    const yOff = (1 - ease) * 240;

    const clip = state.charging ? clips.charge : clips.peek;
    const img = getLoopFrame(clip, elapsed, state.charging ? 12 : 8.5);
    if (img) {
      const th = 225;
      const tw = (img.naturalWidth / img.naturalHeight) * th;
      const x = W - tw - 28 + tremorX;
      const y = H - th - 4 + yOff;
      ctx.drawImage(img, x, y, tw, th);
    }
  }

  function drawClones(now) {
    for (const c of state.clones) {
      const img = c.kind === "run"
        ? getLoopFrame(clips.run, now + c.offset, 12.5)
        : getLoopFrame(clips.hover, now + c.offset, 10);
      if (!img) continue;
      const aspect = img.naturalWidth / img.naturalHeight;
      const ch = c.size;
      const cw = ch * aspect;
      ctx.save();
      ctx.translate(c.x + c.size / 2, c.y + c.size / 2);
      if (c.kind === "run" && c.vx < 0) ctx.scale(-1, 1);
      if (c.angle) ctx.rotate((c.angle * Math.PI) / 180);
      ctx.drawImage(img, -cw / 2, -ch / 2, cw, ch);
      ctx.restore();
    }
  }

  function renderLaugh(elapsed, now) {
    // 实时更新极简大号数字计时器
    const liveDur = state.durationBase + Math.max(0, now - state.durationSyncTs);
    bigTimer.textContent = fmtClock(liveDur);

    // 阶段 3 屏幕四边弹跳分身（奔跑 + 旋转悬停狂笑，无文字弹幕）
    if (state.clones.length > 0) {
      for (const c of state.clones) {
        c.x += c.vx;
        c.y += c.vy;
        c.angle += c.vAngle;
        if (c.x < 8) { c.x = 8; c.vx = Math.abs(c.vx); }
        else if (c.x + c.size > W - 8) { c.x = W - 8 - c.size; c.vx = -Math.abs(c.vx); }
        if (c.y < 8) { c.y = 8; c.vy = Math.abs(c.vy); }
        else if (c.y + c.size > H - 8) { c.y = H - 8 - c.size; c.vy = -Math.abs(c.vy); }
      }
      drawClones(now);
    }

    // 阶段 2A：前 1.2s 从右侧平滑奔跑入场（借鉴 cat-gatekeeper 横移霸屏感）
    if (elapsed < ENTRY_RUN_DURATION) {
      const t = clamp01(elapsed / ENTRY_RUN_DURATION);
      const posT = easeOutCubic(t);
      const img = getLoopFrame(clips.run, elapsed, 13.5);
      if (img) {
        const th = H * 0.88;
        const tw = (img.naturalWidth / img.naturalHeight) * th;
        const startX = W + tw * 0.55;
        const endX = W * 0.5;
        const cx = startX + (endX - startX) * posT;
        const bounce = Math.abs(Math.sin(elapsed * 18)) * -18 * (1 - t * 0.5);
        const cy = H - th * 0.5 + 12 + bounce;

        ctx.save();
        ctx.translate(cx, cy);
        ctx.scale(-1, 1); // 朝左跑进屏幕中央
        ctx.drawImage(img, -tw / 2, -th / 2, tw, th);
        ctx.restore();
      }
      return;
    }

    // 站定瞬间拉响纯正原版奶蛙笑声（大笑与分身统一只用原声）
    const laughElapsed = elapsed - ENTRY_RUN_DURATION;
    if (!state.laughAudioStarted) {
      state.laughAudioStarted = true;
      audio.play("laugh", true);
    }

    // 阶段 2B：92vh 巨型高清 3D 奶蛙居中捧腹大笑（赖着不走时平滑逼近放大）
    const animFps = state.isRelapse || state.escalationLevel >= 1 ? 12.2 : 10.5;
    const img = getLoopFrame(clips.laugh, laughElapsed, animFps);
    if (img) {
      const targetScale = 1.0 + Math.min(0.16, state.escalationLevel * 0.06);
      state.currentScale += (targetScale - state.currentScale) * 0.06;

      const th = H * 0.92 * state.currentScale;
      const tw = (img.naturalWidth / img.naturalHeight) * th;
      const cx = W * 0.5;
      const cy = H - th * 0.49;
      ctx.drawImage(img, cx - tw / 2, cy - th / 2, tw, th);
    }
  }

  function renderRetreat(elapsed, now) {
    // 8 帧委屈动画严格只播一遍（0.80 秒）并同步淡出
    const totalDur = clips.retreat.length / RETREAT_FRAMES_FPS;
    const t = clamp01(elapsed / totalDur);
    if (t >= 1) {
      finishToIdle();
      return;
    }

    const fade = 1 - easeInCubic(t);
    ctx.save();
    ctx.globalAlpha = fade;

    if (state.clones.length > 0) {
      for (const c of state.clones) {
        c.x += c.vx;
        c.y += c.vy;
        c.angle += c.vAngle;
      }
      drawClones(now);
    }

    const img = getOnceFrame(clips.retreat, elapsed, RETREAT_FRAMES_FPS);
    if (img) {
      const shrink = 1 - 0.22 * easeInCubic(t);
      const th = H * 0.80 * shrink;
      const tw = (img.naturalWidth / img.naturalHeight) * th;
      const cx = W * 0.5;
      const cy = H - th * 0.48 + easeInCubic(t) * (H * 0.14);
      ctx.drawImage(img, cx - tw / 2, cy - th / 2, tw, th);
    }
    ctx.restore();
  }

  function renderPraise(elapsed) {
    if (elapsed >= state.praiseDuration) {
      finishToIdle();
      return;
    }

    let slide = 1;
    if (elapsed < 0.32) slide = easeOutBack(elapsed / 0.32);
    else if (elapsed > state.praiseDuration - 0.36) {
      slide = 1 - easeInCubic((elapsed - (state.praiseDuration - 0.36)) / 0.36);
    }
    const yOff = (1 - slide) * 260;

    // 彩色礼花粒子
    const cfFade = clamp01(1 - Math.max(0, elapsed - 1.5) / 1.8);
    if (cfFade > 0.02) {
      ctx.save();
      ctx.globalAlpha = cfFade;
      for (const p of state.confetti) {
        p.x += p.vx;
        p.y += p.vy;
        p.vy += 0.22;
        p.vx *= 0.985;
        p.rot += p.vRot;
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.fillStyle = p.color;
        ctx.fillRect(-p.size / 2, -p.size * 0.3, p.size, p.size * 0.6);
        ctx.restore();
      }
      ctx.restore();
    }

    const useWave = elapsed > state.praiseDuration * 0.72;
    const img = useWave
      ? getLoopFrame(clips.wave, elapsed, 8.5)
      : getLoopFrame(clips.praise, elapsed, 2.5);
    if (img) {
      const hop = Math.abs(Math.sin(elapsed * 7.5)) * 20;
      const sx = 1 + 0.05 * Math.cos(elapsed * 15);
      const sy = 1 - 0.05 * Math.cos(elapsed * 15);
      const tilt = Math.sin(elapsed * 7.5) * 0.12;
      const th = 225;
      const tw = (img.naturalWidth / img.naturalHeight) * th;

      ctx.save();
      ctx.translate(W - 150, H - th / 2 - 12 - hop + yOff);
      ctx.rotate(tilt);
      ctx.scale(sx, sy);
      ctx.drawImage(img, -tw / 2, -th / 2, tw, th);
      ctx.restore();
    }
  }
})();
