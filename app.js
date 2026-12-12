(() => {
  "use strict";

  const $ = (id) => document.getElementById(id);
  const els = {
    btnTurnMode: $("btnTurnMode"),
    btnSimpleMode: $("btnSimpleMode"),
    btnSettings: $("btnSettings"),
    btnFullscreen: $("btnFullscreen"),
    settingsPanel: $("settingsPanel"),
    currentPlayer: $("currentPlayer"),
    playerColor: $("playerColor"),
    playerName: $("playerName"),
    timeDisplay: $("timeDisplay"),
    progressBar: $("progressBar"),
    progressFill: $("progressFill"),
    statusText: $("statusText"),
    srAnnouncements: $("srAnnouncements"),
    btnNext: $("btnNext"),
    btnPrev: $("btnPrev"),
    btnPause: $("btnPause"),
    btnReset: $("btnReset"),
    customTimeForm: $("customTimeForm"),
    customMinutes: $("customMinutes"),
    customSeconds: $("customSeconds"),
    btnApplyTime: $("btnApplyTime"),
    playersEditor: $("playersEditor"),
    playerCount: $("playerCount"),
    playerInputs: $("playerInputs"),
    soundEnabled: $("soundEnabled"),
    vibrationEnabled: $("vibrationEnabled"),
    warningSoundEnabled: $("warningSoundEnabled")
  };

  const STORAGE_KEY = "rumiTimer.v2";
  const colors = ["#e85d75", "#4d96d9", "#48a878", "#e5a93d", "#9b6acb", "#e67e45"];
  const nameInputs = Array.from({ length: 6 }, (_, i) => $(`player${i + 1}`));
  const presetButtons = Array.from(document.querySelectorAll("[data-seconds]"));
  const defaultNames = Array.from({ length: 6 }, (_, i) => `プレイヤー${i + 1}`);

  function readSettings() {
    try {
      const value = JSON.parse(localStorage.getItem(STORAGE_KEY) || "{}");
      return value && typeof value === "object" ? value : {};
    } catch {
      return {};
    }
  }

  const saved = readSettings();
  const savedNames = Array.isArray(saved.names)
    ? saved.names
    : Array.isArray(saved.players)
      ? saved.players.map((player) => player && player.name)
      : [];
  const savedCount = Number(saved.playerCount ?? saved.count);
  const savedDuration = Number(saved.durationSec);

  const state = {
    mode: saved.mode === "simple" ? "simple" : "turn",
    players: defaultNames.map((name, i) => ({
      name: typeof savedNames[i] === "string" ? savedNames[i] : name
    })),
    playerCount: Number.isFinite(savedCount)
      ? Math.min(6, Math.max(2, Math.round(savedCount)))
      : 2,
    currentIdx: 0,
    durationSec: Number.isFinite(savedDuration) && savedDuration >= 5
      ? Math.min(3600, Math.round(savedDuration))
      : 60,
    remainingMs: 0,
    endAt: 0,
    running: false,
    paused: false,
    finished: false,
    soundEnabled: typeof saved.soundEnabled === "boolean" ? saved.soundEnabled : true,
    vibrationEnabled: typeof saved.vibrationEnabled === "boolean" ? saved.vibrationEnabled : true,
    warningSoundEnabled: typeof saved.warningSoundEnabled === "boolean"
      ? saved.warningSoundEnabled
      : true
  };
  state.remainingMs = state.durationSec * 1000;

  let frameId = null;
  let audioContext = null;
  let wakeLock = null;
  let wakeLockRequest = 0;
  let lastWarningSecond = null;
  let resetConfirmationTimer = null;
  let finishFlashTimer = null;

  function persist() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({
        mode: state.mode,
        names: state.players.map((player) => player.name),
        playerCount: state.playerCount,
        durationSec: state.durationSec,
        soundEnabled: state.soundEnabled,
        vibrationEnabled: state.vibrationEnabled,
        warningSoundEnabled: state.warningSoundEnabled
      }));
    } catch {
      // The timer remains usable if storage is unavailable.
    }
  }

  function announce(message) {
    els.statusText.textContent = message;
    els.srAnnouncements.textContent = message;
  }

  function currentName() {
    return state.players[state.currentIdx].name.trim() || defaultNames[state.currentIdx];
  }

  function formatTime(milliseconds) {
    const seconds = Math.max(0, Math.ceil(milliseconds / 1000));
    return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
  }

  function renderPlayer() {
    const color = colors[state.currentIdx];
    document.body.style.setProperty("--player-color", color);
    els.playerColor.style.backgroundColor = color;
    els.playerName.textContent = currentName();
  }

  function renderTimer() {
    els.timeDisplay.textContent = formatTime(state.remainingMs);
    const ratio = Math.min(1, Math.max(0, state.remainingMs / (state.durationSec * 1000)));
    els.progressFill.style.width = `${ratio * 100}%`;
    els.progressBar.setAttribute("aria-valuemin", "0");
    els.progressBar.setAttribute("aria-valuemax", String(state.durationSec));
    els.progressBar.setAttribute("aria-valuenow", String(Math.ceil(state.remainingMs / 1000)));
    els.progressBar.setAttribute("aria-valuetext", formatTime(state.remainingMs));

    document.body.classList.toggle(
      "warning",
      state.running && state.remainingMs > 0 && state.remainingMs <= 10000
    );

    els.btnNext.textContent = state.mode === "turn"
      ? state.running || state.paused || state.finished
        ? "次の人へ"
        : "スタート"
      : state.running || state.paused || state.finished
        ? "もう一度"
        : "スタート";
    presetButtons.forEach((button) => {
      const active = Number(button.dataset.seconds) === state.durationSec;
      button.setAttribute("aria-pressed", String(active));
      button.classList.toggle("is-active", active);
    });
    els.btnPause.textContent = state.paused ? "再開" : "一時停止";
    els.btnPause.disabled = !state.running && !state.paused;
  }

  function renderMode() {
    const isTurn = state.mode === "turn";
    els.btnTurnMode.setAttribute("aria-pressed", String(isTurn));
    els.btnSimpleMode.setAttribute("aria-pressed", String(!isTurn));
    els.playersEditor.hidden = !isTurn;
    els.currentPlayer.hidden = !isTurn;
    els.btnPrev.hidden = !isTurn;
    renderPlayer();
    renderTimer();
  }

  function renderPlayersEditor() {
    els.playerCount.value = String(state.playerCount);
    nameInputs.forEach((input, i) => {
      if (!input) return;
      input.value = state.players[i].name;
      const wrapper = input.closest("[data-player], .player-input, .player-row, label")
        || (input.parentElement !== els.playerInputs ? input.parentElement : input);
      wrapper.hidden = i >= state.playerCount;
    });
  }

  function prepareAudio() {
    if (!state.soundEnabled && !state.warningSoundEnabled) return;
    try {
      const AudioContextClass = window.AudioContext || window.webkitAudioContext;
      if (!AudioContextClass) return;
      if (!audioContext) audioContext = new AudioContextClass();
      if (audioContext.state === "suspended") {
        audioContext.resume().catch(() => {});
      }
    } catch {
      // Audio is optional.
    }
  }

  function beep(frequency, duration, delay = 0, volume = 0.12) {
    if (!audioContext || audioContext.state !== "running") return;
    try {
      const start = audioContext.currentTime + delay;
      const oscillator = audioContext.createOscillator();
      const gain = audioContext.createGain();
      oscillator.type = "sine";
      oscillator.frequency.value = frequency;
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(volume, start + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
      oscillator.connect(gain);
      gain.connect(audioContext.destination);
      oscillator.start(start);
      oscillator.stop(start + duration + 0.01);
    } catch {
      // Audio is optional.
    }
  }

  async function releaseWakeLock() {
    wakeLockRequest += 1;
    const lock = wakeLock;
    wakeLock = null;
    if (lock) {
      try {
        await lock.release();
      } catch {
        // The browser may already have released it.
      }
    }
  }

  async function requestWakeLock() {
    if (!state.running || !navigator.wakeLock || document.visibilityState !== "visible") return;
    const requestId = ++wakeLockRequest;
    try {
      const lock = await navigator.wakeLock.request("screen");
      if (requestId !== wakeLockRequest || !state.running || document.visibilityState !== "visible") {
        await lock.release();
        return;
      }
      if (wakeLock && wakeLock !== lock) {
        try {
          await wakeLock.release();
        } catch {
          // The previous lock may already have been released.
        }
      }
      wakeLock = lock;
      lock.addEventListener("release", () => {
        if (wakeLock === lock) wakeLock = null;
      });
    } catch {
      // Wake lock is not supported or was denied.
    }
  }

  function cancelFrame() {
    if (frameId !== null) {
      cancelAnimationFrame(frameId);
      frameId = null;
    }
  }

  function clearResetConfirmation() {
    if (resetConfirmationTimer !== null) clearTimeout(resetConfirmationTimer);
    resetConfirmationTimer = null;
    els.btnReset.textContent = els.btnReset.dataset.originalLabel || "リセット";
  }

  function clearFinishFlash() {
    if (finishFlashTimer !== null) clearTimeout(finishFlashTimer);
    finishFlashTimer = null;
    document.body.classList.remove("finished");
  }

  function stopAndReset() {
    cancelFrame();
    releaseWakeLock();
    clearFinishFlash();
    state.currentIdx = 0;
    state.remainingMs = state.durationSec * 1000;
    state.endAt = 0;
    state.running = false;
    state.paused = false;
    state.finished = false;
    lastWarningSecond = null;
    renderPlayer();
    renderTimer();
    announce("準備完了");
  }

  function finish() {
    cancelFrame();
    state.remainingMs = 0;
    state.endAt = 0;
    state.running = false;
    state.paused = false;
    state.finished = true;
    releaseWakeLock();
    renderTimer();

    if (state.soundEnabled) {
      beep(880, 0.16, 0);
      beep(880, 0.16, 0.25);
      beep(1100, 0.32, 0.5);
    }
    if (state.vibrationEnabled && typeof navigator.vibrate === "function") {
      try {
        navigator.vibrate([300, 100, 300, 100, 600]);
      } catch {
        // Vibration is optional.
      }
    }
    clearFinishFlash();
    document.body.classList.add("finished");
    finishFlashTimer = setTimeout(clearFinishFlash, 1200);
    announce(state.mode === "turn" ? `${currentName()}、時間です` : "時間です");
  }

  function tick() {
    frameId = null;
    if (!state.running) return;
    state.remainingMs = Math.max(0, state.endAt - Date.now());
    if (state.remainingMs <= 0) {
      finish();
      return;
    }

    const wholeSecond = Math.ceil(state.remainingMs / 1000);
    if (wholeSecond <= 10 && wholeSecond !== lastWarningSecond) {
      lastWarningSecond = wholeSecond;
      if (state.warningSoundEnabled) beep(660, 0.06, 0, 0.06);
    }
    renderTimer();
    frameId = requestAnimationFrame(tick);
  }

  function startTurn() {
    cancelFrame();
    clearFinishFlash();
    state.remainingMs = state.durationSec * 1000;
    state.endAt = Date.now() + state.remainingMs;
    state.running = true;
    state.paused = false;
    state.finished = false;
    lastWarningSecond = null;
    renderPlayer();
    renderTimer();
    announce(state.mode === "turn" ? `${currentName()}の番です` : "スタート");
    requestWakeLock();
    tick();
  }

  function next() {
    prepareAudio();
    clearResetConfirmation();
    if (state.mode === "turn" && (state.running || state.finished)) {
      state.currentIdx = (state.currentIdx + 1) % state.playerCount;
    }
    startTurn();
  }

  function previous() {
    if (state.mode !== "turn") return;
    prepareAudio();
    clearResetConfirmation();
    state.currentIdx = (state.currentIdx - 1 + state.playerCount) % state.playerCount;
    startTurn();
  }

  function togglePause() {
    if (state.running) {
      state.remainingMs = Math.max(0, state.endAt - Date.now());
      if (state.remainingMs === 0) {
        finish();
        return;
      }
      cancelFrame();
      state.running = false;
      state.paused = true;
      state.endAt = 0;
      releaseWakeLock();
      renderTimer();
      announce("一時停止中");
    } else if (state.paused) {
      prepareAudio();
      state.running = true;
      state.paused = false;
      state.endAt = Date.now() + state.remainingMs;
      renderTimer();
      announce("再開");
      requestWakeLock();
      tick();
    }
  }

  function setMode(mode) {
    if (state.mode === mode) return;
    state.mode = mode;
    clearResetConfirmation();
    stopAndReset();
    renderMode();
    persist();
  }

  function setDuration(seconds) {
    state.durationSec = Math.min(3600, Math.max(5, Math.round(seconds)));
    clearResetConfirmation();
    stopAndReset();
    persist();
  }

  els.btnReset.dataset.originalLabel = els.btnReset.textContent.trim() || "リセット";
  els.btnNext.addEventListener("click", next);
  els.timeDisplay.addEventListener("click", next);
  els.btnPrev.addEventListener("click", previous);
  els.btnPause.addEventListener("click", togglePause);

  els.btnReset.addEventListener("click", () => {
    if (resetConfirmationTimer !== null) {
      clearResetConfirmation();
      stopAndReset();
      return;
    }
    els.btnReset.textContent = "本当にリセット？";
    resetConfirmationTimer = setTimeout(clearResetConfirmation, 3000);
  });

  els.btnTurnMode.addEventListener("click", () => setMode("turn"));
  els.btnSimpleMode.addEventListener("click", () => setMode("simple"));

  els.btnSettings.addEventListener("click", () => {
    els.settingsPanel.hidden = !els.settingsPanel.hidden;
    els.btnSettings.setAttribute("aria-expanded", String(!els.settingsPanel.hidden));
  });

  els.btnFullscreen.addEventListener("click", async () => {
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else if (document.documentElement.requestFullscreen) {
        await document.documentElement.requestFullscreen();
      }
    } catch {
      announce("全画面表示を切り替えられませんでした");
    }
  });

  presetButtons.forEach((button) => {
    button.addEventListener("click", () => {
      const seconds = Number(button.dataset.seconds);
      if (Number.isFinite(seconds) && seconds > 0) setDuration(seconds);
    });
  });

  function applyCustomTime(event) {
    if (event) event.preventDefault();
    const minutesText = els.customMinutes.value.trim();
    const secondsText = els.customSeconds.value.trim();
    const minutes = minutesText === "" ? 0 : Number(minutesText);
    const seconds = secondsText === "" ? 0 : Number(secondsText);
    if (
      (minutesText === "" && secondsText === "") ||
      !Number.isFinite(minutes) || !Number.isFinite(seconds) ||
      !Number.isInteger(minutes) || !Number.isInteger(seconds) ||
      minutes < 0 || seconds < 0
    ) {
      announce("時間を正しく入力してください");
      return;
    }
    setDuration(minutes * 60 + seconds);
  }

  els.customTimeForm.addEventListener("submit", applyCustomTime);
  if (els.btnApplyTime.type !== "submit") {
    els.btnApplyTime.addEventListener("click", applyCustomTime);
  }

  els.playerCount.addEventListener("change", () => {
    const count = Number(els.playerCount.value);
    if (!Number.isFinite(count)) return;
    state.playerCount = Math.min(6, Math.max(2, Math.round(count)));
    state.currentIdx %= state.playerCount;
    renderPlayersEditor();
    renderPlayer();
    persist();
  });

  nameInputs.forEach((input, i) => {
    if (!input) return;
    input.addEventListener("input", () => {
      state.players[i].name = input.value;
      renderPlayer();
      persist();
    });
  });

  [
    [els.soundEnabled, "soundEnabled"],
    [els.vibrationEnabled, "vibrationEnabled"],
    [els.warningSoundEnabled, "warningSoundEnabled"]
  ].forEach(([input, key]) => {
    input.checked = state[key];
    input.addEventListener("change", () => {
      state[key] = input.checked;
      if (input.checked && (key === "soundEnabled" || key === "warningSoundEnabled")) {
        prepareAudio();
      }
      persist();
    });
  });

  document.addEventListener("keydown", (event) => {
    const target = event.target;
    if (
      target instanceof Element &&
      (target.closest("input, select, textarea, button, [contenteditable]:not([contenteditable='false'])"))
    ) return;

    if (event.code === "Space" || event.key === " ") {
      event.preventDefault();
      next();
    } else if (event.key === "ArrowLeft" && state.mode === "turn") {
      event.preventDefault();
      previous();
    } else if (event.key === "Escape") {
      togglePause();
    }
  });

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && state.running) {
      if (state.endAt <= Date.now()) {
        finish();
      } else {
        requestWakeLock();
        cancelFrame();
        tick();
      }
    }
  });

  renderPlayersEditor();
  renderMode();
  els.btnSettings.setAttribute("aria-expanded", String(!els.settingsPanel.hidden));

  if ("serviceWorker" in navigator) {
    window.addEventListener("load", () => {
      navigator.serviceWorker.register("./sw.js").catch(() => {});
    });
  }
})();

// 共有導線（本体には依存しない独立スクリプト）
// Web Share API / URLコピー / PWAインストール案内を提供する。
// 対応していない環境では静かに無効化し、本体のタイマー動作には一切影響しない。
(() => {
  "use strict";

  var SHARE_URL = "https://rumi-timer.siraisitaro.workers.dev/";
  var SHARE_TITLE = "Rumi Timer（ラミータイマー）";
  var SHARE_TEXT = "ラミィキューブ用のターンタイマー。インストール不要で開いてすぐ使えます。";

  var btnShare = document.getElementById("btnShare");
  var btnCopy = document.getElementById("btnCopyUrl");
  var btnInstall = document.getElementById("btnInstall");
  var status = document.getElementById("shareStatus");
  if (!btnShare && !btnCopy && !btnInstall) return;

  function say(message) {
    if (status) status.textContent = message;
  }

  function copyUrl() {
    function done() { say("URLをコピーしました"); }
    function failed() { say("コピーできませんでした。URLはこちら: " + SHARE_URL); }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(SHARE_URL).then(done, function () {
        fallbackCopy() ? done() : failed();
      });
    } else {
      fallbackCopy() ? done() : failed();
    }
  }

  function fallbackCopy() {
    try {
      var ta = document.createElement("textarea");
      ta.value = SHARE_URL;
      ta.setAttribute("readonly", "");
      ta.style.position = "absolute";
      ta.style.left = "-9999px";
      document.body.appendChild(ta);
      ta.select();
      var ok = document.execCommand("copy");
      document.body.removeChild(ta);
      return !!ok;
    } catch (e) {
      return false;
    }
  }

  if (btnShare) {
    if (typeof navigator.share !== "function") {
      // 共有APIが無い環境では「URLをコピー」に役割を寄せる
      btnShare.hidden = true;
    } else {
      btnShare.addEventListener("click", function () {
        navigator.share({ title: SHARE_TITLE, text: SHARE_TEXT, url: SHARE_URL })
          .catch(function () { /* ユーザーがキャンセルした場合は何もしない */ });
      });
    }
  }

  if (btnCopy) {
    btnCopy.addEventListener("click", copyUrl);
  }

  // PWAインストール: beforeinstallprompt が来たときだけボタンを出す
  var deferredPrompt = null;
  window.addEventListener("beforeinstallprompt", function (event) {
    event.preventDefault();
    deferredPrompt = event;
    if (btnInstall) btnInstall.hidden = false;
  });
  if (btnInstall) {
    btnInstall.addEventListener("click", function () {
      if (!deferredPrompt) {
        say("ブラウザのメニューから「ホーム画面に追加」を選んでください");
        return;
      }
      deferredPrompt.prompt();
      deferredPrompt.userChoice.then(function () { deferredPrompt = null; });
    });
  }
  window.addEventListener("appinstalled", function () {
    if (btnInstall) btnInstall.hidden = true;
    say("ホーム画面に追加しました");
  });
})();

// タイトル画面: 起動時はタイトルを表示し、「はじめる」でタイマーへ。
// タイマー本体とは独立に動き、ヘッダーの「タイトル」ボタンで戻れる。
(() => {
  "use strict";
  var titleScreen = document.getElementById("titleScreen");
  var appMain = document.getElementById("appMain");
  var btnStart = document.getElementById("btnStart");
  var btnBack = document.getElementById("btnBackToTitle");
  if (!titleScreen || !appMain) return;

  function showTimer() {
    titleScreen.hidden = true;
    appMain.hidden = false;
    var next = document.getElementById("btnNext");
    if (next) next.focus({ preventScroll: true });
    window.scrollTo(0, 0);
  }

  function showTitle() {
    appMain.hidden = true;
    titleScreen.hidden = false;
    if (btnStart) btnStart.focus({ preventScroll: true });
    window.scrollTo(0, 0);
  }

  if (btnStart) btnStart.addEventListener("click", showTimer);
  if (btnBack) btnBack.addEventListener("click", showTitle);
})();
