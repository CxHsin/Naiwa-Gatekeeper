(() => {
  const { invoke } = window.__TAURI__.core;
  const { listen } = window.__TAURI__.event;

  let cfg = null;
  let inSettings = false;
  let activeRuleKey = "keywords";
  let recordingHotkey = false;
  let previewLaughActive = false;
  let lastSnap = null;

  const RULE_PLACEHOLDERS = {
    keywords: "输入关键词（如 bilibili），回车添加",
    processes: "输入进程名（如 Douyin.exe），回车添加",
    whitelist: "输入白名单（如 腾讯会议），回车添加",
  };

  const $ = (id) => document.getElementById(id);

  function fmtClock(sec) {
    const s = Math.max(0, Math.ceil(sec));
    const m = Math.floor(s / 60);
    const r = s % 60;
    return `${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}`;
  }

  function fmtCompact(sec) {
    const s = Math.max(0, Math.floor(sec));
    if (s < 60) return `${s}s`;
    const m = Math.floor(s / 60);
    const r = s % 60;
    return `${m}m${r ? r + "s" : ""}`;
  }

  // ============== 视图切换（首页 <-> 齿轮设置页） ==============
  function setSettingsOpen(open) {
    inSettings = open;
    $("viewHome").classList.toggle("active", !open);
    $("viewSettings").classList.toggle("active", open);
    $("icoGear").classList.toggle("hidden", open);
    $("icoBack").classList.toggle("hidden", !open);
    $("btnToggleSettings").title = open ? "返回" : "设置";
    if (!open && recordingHotkey) {
      recordingHotkey = false;
      renderConfigToUI();
    }
  }

  $("btnToggleSettings").addEventListener("click", () => setSettingsOpen(!inSettings));
  $("btnMinimize").addEventListener("click", () => invoke("minimize_main_window"));
  $("btnClose").addEventListener("click", () => invoke("hide_main_window"));
  $("btnQuit").addEventListener("click", () => invoke("quit_app"));

  // ============== 规则胶囊管理 ==============
  function getRuleList() {
    if (!cfg) return [];
    if (activeRuleKey === "keywords") return cfg.keywords || [];
    if (activeRuleKey === "processes") return cfg.processes || [];
    return cfg.whitelist_keywords || [];
  }

  function setRuleList(list) {
    if (!cfg) return;
    if (activeRuleKey === "keywords") cfg.keywords = list;
    else if (activeRuleKey === "processes") cfg.processes = list;
    else cfg.whitelist_keywords = list;
  }

  function renderTags() {
    const list = getRuleList();
    $("ruleCount").textContent = `${list.length} 项`;
    $("inpAddTag").placeholder = RULE_PLACEHOLDERS[activeRuleKey];

    const container = $("tagList");
    container.innerHTML = "";
    if (list.length === 0) {
      const empty = document.createElement("div");
      empty.className = "tag-empty";
      empty.textContent = "暂无规则";
      container.appendChild(empty);
      return;
    }

    list.forEach((item, idx) => {
      const chip = document.createElement("span");
      chip.className = "tag-chip";
      const txt = document.createElement("span");
      txt.textContent = item;
      chip.appendChild(txt);

      const del = document.createElement("button");
      del.className = "tag-del";
      del.textContent = "×";
      del.addEventListener("click", () => {
        setRuleList(getRuleList().filter((_, i) => i !== idx));
        renderTags();
        pushConfig();
      });
      chip.appendChild(del);
      container.appendChild(chip);
    });
  }

  function addTagFromInput() {
    if (!cfg) return;
    const raw = $("inpAddTag").value.trim();
    if (!raw) return;
    const list = getRuleList();
    if (!list.some((x) => x.toLowerCase() === raw.toLowerCase())) {
      setRuleList([raw, ...list]);
      renderTags();
      pushConfig();
    }
    $("inpAddTag").value = "";
  }

  // ============== 配置同步 ==============
  function renderConfigToUI() {
    if (!cfg) return;
    $("chkEnabled").checked = cfg.enabled;
    $("inpFocusMin").value = cfg.focus_reward_minutes;
    $("inpThreshold").value = cfg.threshold_seconds;
    $("btnSnoozeNow").textContent = `歇 ${cfg.snooze_minutes} 分`;

    if (!lastSnap || !lastSnap.in_focus_session) {
      if (!lastSnap || !lastSnap.is_snoozed) {
        $("clockDisplay").textContent = fmtClock(cfg.focus_reward_minutes * 60);
      }
    }

    if (!recordingHotkey) {
      $("btnHotkey").textContent = cfg.dismiss_hotkey || "Alt+Q";
      $("btnHotkey").classList.remove("recording");
    }

    $("chkSound").checked = cfg.sound_enabled;
    const volInt = Math.round(cfg.volume * 100);
    $("rngVolume").value = volInt;
    $("lblVolume").textContent = `${volInt}%`;

    document.querySelectorAll(".snooze-preset").forEach((el) => {
      el.classList.toggle("active", parseInt(el.dataset.mins, 10) === cfg.snooze_minutes);
    });
    renderTags();
  }

  async function pushConfig() {
    if (!cfg) return;
    try {
      await invoke("save_config", { newConfig: cfg });
    } catch (e) {
      console.error("save_config error:", e);
    }
  }

  function syncGeneral() {
    if (!cfg) return;
    const clampVal = (id, min, max, fallback) => {
      const n = parseInt($(id).value, 10);
      const v = Number.isNaN(n) ? fallback : Math.max(min, Math.min(max, n));
      $(id).value = v;
      return v;
    };
    cfg.focus_reward_minutes = clampVal("inpFocusMin", 1, 180, 45);
    cfg.threshold_seconds = clampVal("inpThreshold", 5, 7200, 15);
    cfg.sound_enabled = $("chkSound").checked;

    const volInt = parseInt($("rngVolume").value, 10) || 0;
    $("lblVolume").textContent = `${volInt}%`;
    cfg.volume = volInt / 100;

    renderConfigToUI();
    pushConfig();
  }

  // 步进器
  document.querySelectorAll(".stepper").forEach((wrap) => {
    const inp = wrap.querySelector("input");
    const baseStep = parseInt(wrap.dataset.step, 10) || 1;
    const min = parseInt(wrap.dataset.min, 10) || 1;
    const max = parseInt(wrap.dataset.max, 10) || 9999;

    wrap.querySelectorAll(".step-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const dir = parseInt(btn.dataset.dir, 10);
        const cur = parseInt(inp.value, 10) || min;
        // 超时超过 60 秒后按 30 秒步进，调节更顺手
        let step = baseStep;
        if (inp.id === "inpThreshold" && (cur > 60 || (cur === 60 && dir > 0))) {
          step = 30;
        }
        inp.value = Math.max(min, Math.min(max, cur + dir * step));
        syncGeneral();
      });
    });
    inp.addEventListener("change", syncGeneral);
  });

  // 快捷键录制
  function normalizeKeyName(e) {
    const k = e.key;
    if (["Control", "Alt", "Shift", "Meta"].includes(k)) return null;
    if (k === " ") return "Space";
    if (k === "Escape") return "Esc";
    if (/^F([1-9]|1[0-2])$/i.test(k)) return k.toUpperCase();
    if (/^[a-zA-Z0-9]$/.test(k)) return k.toUpperCase();
    return null;
  }

  $("btnHotkey").addEventListener("click", () => {
    recordingHotkey = !recordingHotkey;
    if (recordingHotkey) {
      $("btnHotkey").textContent = "按下按键...";
      $("btnHotkey").classList.add("recording");
    } else {
      renderConfigToUI();
    }
  });

  window.addEventListener("keydown", (e) => {
    if (!recordingHotkey || !cfg) return;
    e.preventDefault();
    e.stopPropagation();

    const mainKey = normalizeKeyName(e);
    if (!mainKey) return;
    if (mainKey === "Esc" && !e.ctrlKey && !e.altKey && !e.shiftKey) {
      recordingHotkey = false;
      renderConfigToUI();
      return;
    }

    const parts = [];
    if (e.ctrlKey) parts.push("Ctrl");
    if (e.altKey) parts.push("Alt");
    if (e.shiftKey) parts.push("Shift");
    if (parts.length === 0 && !mainKey.startsWith("F")) return;
    parts.push(mainKey);

    cfg.dismiss_hotkey = parts.join("+");
    recordingHotkey = false;
    renderConfigToUI();
    pushConfig();
  });

  // 核心动作按钮
  $("btnStartFocus").addEventListener("click", () => {
    const mins = cfg ? cfg.focus_reward_minutes : 45;
    invoke("start_focus", { minutes: mins });
  });
  $("btnStopFocus").addEventListener("click", () => invoke("stop_focus"));
  $("btnSnoozeNow").addEventListener("click", () => invoke("snooze"));
  $("btnCancelSnooze").addEventListener("click", () => invoke("cancel_snooze"));
  $("btnDismiss").addEventListener("click", () => {
    previewLaughActive = false;
    $("btnDismiss").classList.add("hidden");
    invoke("dismiss_overlay");
  });

  // 设置项绑定
  $("chkEnabled").addEventListener("change", () => {
    if (!cfg) return;
    cfg.enabled = $("chkEnabled").checked;
    pushConfig();
  });
  $("chkSound").addEventListener("change", syncGeneral);
  $("rngVolume").addEventListener("input", syncGeneral);

  document.querySelectorAll(".snooze-preset").forEach((el) => {
    el.addEventListener("click", () => {
      if (!cfg) return;
      cfg.snooze_minutes = parseInt(el.dataset.mins, 10) || 15;
      syncGeneral();
    });
  });

  document.querySelectorAll(".pv-chip").forEach((btn) => {
    btn.addEventListener("click", () => {
      const act = btn.dataset.action;
      previewLaughActive = act === "laugh" || act === "escalate";
      if (previewLaughActive) {
        const hk = cfg?.dismiss_hotkey || "Alt+Q";
        $("btnDismiss").textContent = `退场 (${hk})`;
        $("btnDismiss").classList.remove("hidden");
      }
      invoke("preview_action", { action: act });
    });
  });

  // 设置页子 Tab
  document.querySelectorAll(".seg-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".seg-btn").forEach((b) => b.classList.remove("active"));
      document.querySelectorAll(".sub-pane").forEach((p) => p.classList.remove("active"));
      btn.classList.add("active");
      $(`sub-${btn.dataset.sub}`).classList.add("active");
    });
  });

  // 规则标签交互
  document.querySelectorAll(".rule-tab").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".rule-tab").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      activeRuleKey = btn.dataset.rule;
      renderTags();
    });
  });
  $("btnAddTag").addEventListener("click", addTagFromInput);
  $("inpAddTag").addEventListener("keydown", (e) => {
    if (e.key === "Enter") addTagFromInput();
  });

  listen("overlay-command", ({ payload }) => {
    if (payload.cmd === "retreat" || payload.cmd === "stop_all") {
      previewLaughActive = false;
      $("btnDismiss").classList.add("hidden");
    }
  });

  // 实时监控快照更新首页时钟与极简状态
  listen("monitor-snapshot", ({ payload: snap }) => {
    lastSnap = snap;
    const isLaughing = snap.stage === "laugh" || snap.stage === "escalate" || previewLaughActive;
    const hk = cfg?.dismiss_hotkey || "Alt+Q";

    // 状态点
    const dot = $("statusDot");
    if (snap.is_slacking || isLaughing) dot.className = "dot slack";
    else if (snap.monitoring_active) dot.className = "dot on";
    else dot.className = "dot";

    // 大时钟显示
    const clock = $("clockDisplay");
    if (snap.is_snoozed) {
      clock.textContent = fmtClock(snap.snooze_remaining);
      clock.className = "clock snooze";
    } else if (snap.in_focus_session) {
      clock.textContent = fmtClock(snap.focus_remaining_seconds);
      clock.className = snap.is_slacking ? "clock slack" : "clock running";
    } else {
      clock.textContent = fmtClock((cfg ? cfg.focus_reward_minutes : snap.focus_reward_minutes) * 60);
      clock.className = snap.is_slacking ? "clock slack" : "clock";
    }

    // 单行轻状态
    const sub = $("statusSub");
    if (isLaughing) {
      sub.textContent = `摸鱼超时 · 按 ${hk} 退场`;
      sub.className = "status-sub slack";
    } else if (snap.is_snoozed) {
      sub.textContent = "休息中";
      sub.className = "status-sub snooze";
    } else if (snap.stage === "peek") {
      sub.textContent = `即将超时 · ${snap.matched_label}`;
      sub.className = "status-sub peek";
    } else if (snap.is_slacking) {
      sub.textContent = `${snap.matched_label} · ${fmtCompact(snap.slacking_seconds)} / ${fmtCompact(snap.threshold_seconds)}`;
      sub.className = "status-sub slack";
    } else if (snap.is_idle && snap.monitoring_active) {
      sub.textContent = "离开电脑 · 已暂停";
      sub.className = "status-sub";
    } else if (snap.in_focus_session) {
      sub.textContent = "专注中";
      sub.className = "status-sub";
    } else if (snap.always_monitor) {
      sub.textContent = "全天监控中";
      sub.className = "status-sub";
    } else {
      sub.textContent = "准备专注";
      sub.className = "status-sub";
    }

    // 极细进度条（专注时显示专注进度；摸鱼时立即切为红色摸鱼进度）
    const fill = $("progFill");
    if (snap.is_slacking || snap.slacking_seconds > 0.2) {
      const pct = Math.min(100, (snap.slacking_seconds / Math.max(1, snap.threshold_seconds)) * 100);
      fill.style.width = `${pct.toFixed(1)}%`;
      fill.classList.add("danger");
    } else if (snap.in_focus_session && snap.focus_total_seconds > 0) {
      const done = snap.focus_total_seconds - snap.focus_remaining_seconds;
      const pct = Math.min(100, Math.max(0, (done / snap.focus_total_seconds) * 100));
      fill.style.width = `${pct.toFixed(1)}%`;
      fill.classList.remove("danger");
    } else {
      fill.style.width = "0%";
      fill.classList.remove("danger");
    }

    // 按钮组显隐
    if (isLaughing) {
      $("btnDismiss").textContent = `退场 (${hk})`;
      $("btnDismiss").classList.remove("hidden");
    } else {
      $("btnDismiss").classList.add("hidden");
    }

    const activeRun = snap.in_focus_session || snap.is_snoozed;
    $("btnStartFocus").classList.toggle("hidden", activeRun);
    $("runningActions").classList.toggle("hidden", !activeRun);
    $("btnSnoozeNow").classList.toggle("hidden", snap.is_snoozed);
    $("btnCancelSnooze").classList.toggle("hidden", !snap.is_snoozed);
    $("btnStopFocus").classList.toggle("hidden", !snap.in_focus_session);
  });

  listen("config-updated", ({ payload }) => {
    cfg = payload;
    renderConfigToUI();
  });

  invoke("get_config").then((loaded) => {
    cfg = loaded;
    renderConfigToUI();
  });
})();
