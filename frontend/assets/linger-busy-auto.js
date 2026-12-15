/* 桌面和手机的「自动回复」按当前这场存。倒计时只看这一场的 pending。 */
(function () {
  if (window.__lingerBusyAutoInstalled) return;
  window.__lingerBusyAutoInstalled = true;

  var style = document.createElement("style");
  style.textContent = [
    ".linger-busy-auto{position:fixed;z-index:40;display:flex;align-items:center;gap:12px;",
    "box-sizing:border-box;width:min(440px,calc(100vw - 32px));padding:10px 12px 12px;",
    "border-radius:16px;color:var(--linger-ui-text,#e8ecf8);",
    "background:color-mix(in srgb,var(--linger-ui-surface,var(--linger-ui-bg,#161b2b)) 92%,transparent);",
    "border:1px solid color-mix(in srgb,var(--linger-ui-accent,#7c6ff7) 42%,transparent);",
    "box-shadow:0 12px 32px rgba(0,0,0,.32);backdrop-filter:blur(16px);",
    "font:13px/1.3 sans-serif;overflow:hidden}",
    ".linger-busy-auto[hidden]{display:none}",
    ".linger-busy-auto__ring{width:36px;height:36px;flex:none;transform:rotate(-90deg)}",
    ".linger-busy-auto__track,.linger-busy-auto__arc{fill:none;stroke-width:3}",
    ".linger-busy-auto__track{stroke:color-mix(in srgb,var(--linger-ui-accent,#7c6ff7) 22%,transparent)}",
    ".linger-busy-auto__arc{stroke:var(--linger-ui-accent,#7c6ff7);stroke-linecap:round}",
    ".linger-busy-auto__copy{flex:1;min-width:0}",
    ".linger-busy-auto__title{font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}",
    ".linger-busy-auto__secs{display:inline-block;font-variant-numeric:tabular-nums;",
    "color:var(--linger-ui-accent,#9b92ff);font-weight:700}",
    ".linger-busy-auto__secs.is-tick{animation:linger-busy-pop .18s ease}",
    "@keyframes linger-busy-pop{50%{transform:scale(1.14)}}",
    ".linger-busy-auto__note{margin-top:2px;color:var(--linger-ui-text-muted,#9aa3b8);",
    "white-space:nowrap;overflow:hidden;text-overflow:ellipsis}",
    ".linger-busy-auto__skip{flex:none;border:1px solid color-mix(in srgb,var(--linger-ui-danger,#f87171) 55%,transparent);",
    "border-radius:999px;padding:5px 12px;background:transparent;color:var(--linger-ui-danger,#f87171);",
    "font:inherit;font-weight:600;cursor:pointer}",
    ".linger-busy-auto__skip:active{background:var(--linger-ui-danger,#f87171);color:#fff}",
    ".linger-busy-auto__fill{position:absolute;left:0;right:0;bottom:0;height:3px;",
    "background:var(--linger-ui-accent,#7c6ff7);transform-origin:left center;pointer-events:none}",
    "@media (prefers-reduced-motion:reduce){.linger-busy-auto__secs.is-tick{animation:none}}",
    ".linger-busy-mark{display:inline-block;margin-left:6px;padding:0 6px;",
    "border-radius:999px;background:rgba(124,111,247,.18);color:#9b92ff;",
    "font-size:11px;line-height:16px;vertical-align:middle}",
    ".linger-busy-sheet{position:fixed;inset:0;z-index:1200000;display:flex;",
    "align-items:center;justify-content:center;background:rgba(0,0,0,.45)}",
    ".linger-busy-sheet[hidden]{display:none}",
    ".linger-busy-sheet__card{width:min(420px,calc(100vw - 32px));padding:16px;",
    "border-radius:14px;background:var(--linger-ui-surface,var(--linger-ui-bg,#1c1c1c));",
    "color:var(--linger-ui-text,#e8ecf8);border:1px solid var(--linger-ui-border,rgba(148,163,208,.2));",
    "box-shadow:0 16px 40px rgba(0,0,0,.35);font:13px/1.5 sans-serif}",
    ".linger-busy-sheet__head{display:flex;align-items:center;justify-content:space-between}",
    ".linger-busy-sheet__close{border:0;background:transparent;color:inherit;",
    "font:20px/1 sans-serif;cursor:pointer}",
    ".linger-busy-sheet__note{margin:8px 0 12px;color:var(--linger-ui-text-muted,#9aa3b8)}",
    ".linger-busy-sheet__durs{display:flex;flex-wrap:wrap;gap:8px}",
    ".linger-busy-sheet__durs button,.linger-busy-sheet__row button,.linger-busy-sheet__count button{border:1px solid var(--linger-ui-border,rgba(148,163,208,.3));",
    "background:transparent;color:inherit;border-radius:999px;padding:4px 10px;cursor:pointer}",
    ".linger-busy-sheet__durs button.is-on,.linger-busy-sheet__count button.is-on{background:var(--linger-ui-accent,#7c6ff7);color:#fff;border-color:transparent}",
    ".linger-busy-sheet__delay,.linger-busy-sheet__count{display:flex;align-items:center;gap:8px;margin-top:12px}",
    ".linger-busy-sheet__delay input,.linger-busy-sheet__count input{width:64px;box-sizing:border-box;border-radius:8px;",
    "border:1px solid var(--linger-ui-border,rgba(148,163,208,.3));background:transparent;",
    "color:inherit;padding:4px 8px;font:inherit;text-align:center}",
    ".linger-busy-sheet__delay-note{margin:6px 0 0;color:var(--linger-ui-text-muted,#9aa3b8)}",
    ".linger-busy-sheet label{display:block;margin-top:12px}",
    ".linger-busy-sheet textarea{width:100%;box-sizing:border-box;margin-top:6px;resize:vertical;",
    "border-radius:8px;border:1px solid var(--linger-ui-border,rgba(148,163,208,.3));",
    "background:transparent;color:inherit;padding:8px;font:inherit}",
    ".linger-busy-sheet__row{display:flex;gap:8px;margin-top:12px}",
    ".linger-busy-sheet__status{margin:10px 0 0;color:var(--linger-ui-text-muted,#9aa3b8);",
    "font-variant-numeric:tabular-nums}",
    "html[data-linger-busy-until] .linger-ui-toolbar-btn--text .linger-ui-toolbar-btn__label{font-size:0}",
    "html[data-linger-busy-until] .linger-ui-toolbar-btn--text .linger-ui-toolbar-btn__label::after{",
    "content:var(--linger-busy-label);font-size:var(--linger-ui-fs-15,13px);",
    "font-variant-numeric:tabular-nums;white-space:nowrap}"
  ].join("");
  document.head.appendChild(style);

  var bar = document.createElement("div");
  bar.className = "linger-busy-auto";
  bar.hidden = true;
  bar.innerHTML = [
    '<svg class="linger-busy-auto__ring" viewBox="0 0 36 36" aria-hidden="true">',
    '<circle class="linger-busy-auto__track" cx="18" cy="18" r="15"></circle>',
    '<circle class="linger-busy-auto__arc" cx="18" cy="18" r="15"></circle>',
    '</svg>',
    '<div class="linger-busy-auto__copy">',
    '<div class="linger-busy-auto__title"><span class="linger-busy-auto__secs"></span><span class="linger-busy-auto__label"></span></div>',
    '<div class="linger-busy-auto__note"></div>',
    '</div>',
    '<button type="button" class="linger-busy-auto__skip">这次不发</button>',
    '<i class="linger-busy-auto__fill" aria-hidden="true"></i>'
  ].join("");
  document.body.appendChild(bar);
  var secsEl = bar.querySelector(".linger-busy-auto__secs");
  var labelEl = bar.querySelector(".linger-busy-auto__label");
  var noteEl = bar.querySelector(".linger-busy-auto__note");
  var arcEl = bar.querySelector(".linger-busy-auto__arc");
  var fillEl = bar.querySelector(".linger-busy-auto__fill");
  var skip = bar.querySelector(".linger-busy-auto__skip");
  var ringCirc = 2 * Math.PI * 15;
  var motion = 0;
  var dismissed = "";
  var skipping = false;
  var lastWhole = "";

  var sheet = document.createElement("div");
  sheet.className = "linger-busy-sheet";
  sheet.hidden = true;
  sheet.innerHTML = [
    '<div class="linger-busy-sheet__card" role="dialog" aria-label="自动回复">',
    '<div class="linger-busy-sheet__head"><strong>自动回复</strong>',
    '<button type="button" class="linger-busy-sheet__close" aria-label="关闭">×</button></div>',
    '<p class="linger-busy-sheet__note">只作用于当前这场。开着时，这场的每条等待倒计时后都会发下面这句话。次数满了就停，重新打开从 0 再计。Grok Bot 不代回。</p>',
    '<div class="linger-busy-sheet__durs">',
    '<button type="button" data-minutes="0">直到关掉</button>',
    '<button type="button" data-minutes="30">30 分钟</button>',
    '<button type="button" data-minutes="60">1 小时</button>',
    '<button type="button" data-minutes="120">2 小时</button>',
    '</div>',
    '<div class="linger-busy-sheet__delay">',
    '<span>发送前等待</span>',
    '<button type="button" data-step="-1" aria-label="少一秒">−</button>',
    '<input type="number" min="0" max="60" step="1" inputmode="numeric" aria-label="等待秒数" value="2">',
    '<span>秒</span>',
    '<button type="button" data-step="1" aria-label="多一秒">+</button>',
    '</div>',
    '<p class="linger-busy-sheet__delay-note">0 到 60 秒。改了之后，这场正在倒计时的从现在重算。别的会话用自己的秒数。</p>',
    '<div class="linger-busy-sheet__count">',
    '<span>最多代回</span>',
    '<button type="button" data-count="-1" aria-label="少一次">−</button>',
    '<input type="number" min="1" max="99" step="1" inputmode="numeric" aria-label="代回次数" value="3">',
    '<span>次</span>',
    '<button type="button" data-count="1" aria-label="多一次">+</button>',
    '<button type="button" data-unlimited="1">不限</button>',
    '</div>',
    '<p class="linger-busy-sheet__delay-note">1 到 99 次，或点不限。改大、或不限之后，这场还在等的下一条会接着发。改到已用次数及以下，正在倒计时的这次取消。</p>',
    '<label>自动回复这句话<textarea maxlength="80" rows="3" placeholder="我这会儿不在。顺着你现在的做法做下去；要删数据、发版、提交推送、花钱，或有两个方案要选的时候，停下来等我。"></textarea></label>',
    '<div class="linger-busy-sheet__row">',
    '<button type="button" class="linger-busy-sheet__off" hidden>关闭这场自动回复</button>',
    '</div>',
    '<p class="linger-busy-sheet__status"></p>',
    '</div>'
  ].join("");
  document.body.appendChild(sheet);
  var card = sheet.querySelector(".linger-busy-sheet__card");
  var noteInput = sheet.querySelector("textarea");
  var delayInput = sheet.querySelector(".linger-busy-sheet__delay input");
  var maxInput = sheet.querySelector(".linger-busy-sheet__count input");
  var turnOff = sheet.querySelector(".linger-busy-sheet__off");
  var status = sheet.querySelector(".linger-busy-sheet__status");

  var snapshot = { busyAutoPending: [], busyAuto: {}, activeSessionId: "", marks: [] };

  function invoke(name, args) {
    var internals = window.__TAURI_INTERNALS__;
    if (!internals || typeof internals.invoke !== "function") {
      return Promise.reject(new Error("no invoke"));
    }
    return internals.invoke(name, args || {});
  }

  function sessionConfig() {
    var auto = snapshot.busyAuto || {};
    var id = snapshot.activeSessionId || "";
    var sessions = auto.sessions || {};
    var hasEntry = !!(id && Object.prototype.hasOwnProperty.call(sessions, id));
    var entry = hasEntry ? sessions[id] : {};
    var rawDelay = entry.delayMs;
    return {
      id: id,
      enabled: entry.enabled === true,
      minutes: Number(entry.minutes) || 0,
      untilMs: Number(entry.untilMs) || 0,
      note: hasEntry ? (entry.note || "") : (auto.note || ""),
      delayMs: rawDelay == null || rawDelay === "" ? 2000 : Number(rawDelay),
      maxCount: maxCountOf(entry, hasEntry)
    };
  }

  function maxCountOf(entry, hasEntry) {
    if (!hasEntry || !entry || entry.maxCount == null || entry.maxCount === "") return 3;
    var n = Number(entry.maxCount);
    if (!isFinite(n) || n < 0) return 3;
    if (n === 0) return 0;
    return Math.min(99, Math.floor(n));
  }

  function usedCount() {
    var auto = snapshot.busyAuto || {};
    var id = snapshot.activeSessionId || "";
    var sent = auto.sent && auto.sent[id];
    var n = sent && Number(sent.used);
    if (!isFinite(n) || n < 0) return 0;
    return Math.floor(n);
  }

  function remainWords(left) {
    var sec = Math.ceil(Math.max(0, left) / 1000);
    var h = Math.floor(sec / 3600);
    var m = Math.floor((sec % 3600) / 60);
    var s = sec % 60;
    var parts = [];
    if (h) parts.push(h + " 小时");
    if (m) parts.push(m + " 分");
    if (s || !parts.length) parts.push(s + " 秒");
    return parts.join(" ");
  }

  function remainCompact(left) {
    var sec = Math.ceil(Math.max(0, left) / 1000);
    var h = Math.floor(sec / 3600);
    var m = Math.floor((sec % 3600) / 60);
    var s = sec % 60;
    var pad = function (n) { return (n < 10 ? "0" : "") + n; };
    if (h > 0) return h + ":" + pad(m) + ":" + pad(s);
    return m + ":" + pad(s);
  }

  function endClock(until) {
    var d = new Date(until);
    var pad = function (n) { return (n < 10 ? "0" : "") + n; };
    return pad(d.getHours()) + ":" + pad(d.getMinutes()) + ":" + pad(d.getSeconds());
  }

  function windowStatus(cfg, now) {
    if (!cfg.id) return "先打开一场会话";
    var capText = cfg.maxCount === 0 ? "不限" : "上限 " + cfg.maxCount;
    var used = "已用 " + usedCount() + " / " + capText + "。";
    if (!cfg.enabled) return "这场未开启。" + used;
    if (!cfg.untilMs) return "这场已开启，直到关掉。手机上改的也是这场。" + used;
    var left = cfg.untilMs - now;
    if (left <= 0) return "这场已到时，正在停用。" + used;
    return "这场已开启，还剩 " + remainWords(left) + "，" + endClock(cfg.untilMs) + " 结束。手机上改的也是这场。" + used;
  }

  function paintToolbarRemain() {
    var root = document.documentElement;
    var btn = document.querySelector(".linger-ui-toolbar-btn.linger-ui-toolbar-btn--text");
    var cfg = sessionConfig();
    var now = Date.now();
    if (!(cfg.enabled && cfg.untilMs > now)) {
      root.removeAttribute("data-linger-busy-until");
      root.style.removeProperty("--linger-busy-label");
      if (btn) btn.removeAttribute("aria-label");
      return;
    }
    var left = cfg.untilMs - now;
    root.setAttribute("data-linger-busy-until", "1");
    root.style.setProperty("--linger-busy-label", JSON.stringify("自动回复 " + remainCompact(left)));
    if (btn) btn.setAttribute("aria-label", "还剩 " + remainWords(left) + "，" + endClock(cfg.untilMs) + " 结束");
  }

  function pendingForActive() {
    var list = snapshot.busyAutoPending || [];
    var active = snapshot.activeSessionId || "";
    for (var i = 0; i < list.length; i++) {
      if (list[i] && list[i].sessionId === active) return list[i];
    }
    return null;
  }

  function delayOf() {
    var n = Number(sessionConfig().delayMs);
    if (!isFinite(n) || n < 0) n = 2000;
    if (n > 60000) n = 60000;
    return n;
  }

  function shownSeconds() {
    return Math.round(delayOf() / 1000);
  }

  function shownMax() {
    return sessionConfig().maxCount;
  }

  function maxDraft() {
    if (maxInput && String(maxInput.value).trim() !== "") {
      var n = Math.floor(Number(maxInput.value));
      if (isFinite(n)) return n < 1 ? 0 : Math.min(99, n);
    }
    return shownMax();
  }

  function paintMaxField(n) {
    if (maxInput && document.activeElement !== maxInput) {
      maxInput.value = n === 0 ? "" : String(n);
      maxInput.placeholder = n === 0 ? "不限" : "";
    }
    var none = sheet.querySelector("[data-unlimited]");
    if (none) none.classList.toggle("is-on", n === 0);
  }

  function writeLocalMax(n) {
    var id = snapshot.activeSessionId || "";
    if (!id) return;
    if (!snapshot.busyAuto) snapshot.busyAuto = {};
    if (!snapshot.busyAuto.sessions) snapshot.busyAuto.sessions = {};
    if (!snapshot.busyAuto.sessions[id]) snapshot.busyAuto.sessions[id] = {};
    snapshot.busyAuto.sessions[id].maxCount = n;
  }

  function saveMax(count) {
    if (count == null || String(count).trim() === "") {
      paintMaxField(shownMax());
      return;
    }
    var n = Math.floor(Number(count));
    if (!isFinite(n)) {
      paintMaxField(shownMax());
      return;
    }
    if (n < 1) n = 0;
    if (n > 99) n = 99;
    paintMaxField(n);
    if (n === shownMax()) return;
    writeLocalMax(n);
    apply({ maxCount: n });
  }

  function saveDelay(seconds) {
    var n = Math.floor(Number(seconds));
    if (!isFinite(n)) n = 2;
    if (n < 0) n = 0;
    if (n > 60) n = 60;
    delayInput.value = String(n);
    if (n === shownSeconds()) return;
    apply({ delaySeconds: n });
  }

  function placeBar() {
    var composer = document.querySelector(".linger-ui-composer");
    if (!composer) {
      bar.style.left = "50%";
      bar.style.top = "auto";
      bar.style.bottom = "96px";
      bar.style.transform = "translateX(-50%)";
      bar.style.width = "min(440px, calc(100vw - 32px))";
      return;
    }
    var rect = composer.getBoundingClientRect();
    var height = bar.offsetHeight || 62;
    bar.style.transform = "none";
    bar.style.bottom = "auto";
    bar.style.left = Math.round(rect.left + 12) + "px";
    bar.style.width = Math.max(220, Math.round(rect.width - 24)) + "px";
    bar.style.top = Math.max(8, Math.round(rect.top - height - 10)) + "px";
  }

  function stopMotion() {
    if (!motion) return;
    cancelAnimationFrame(motion);
    motion = 0;
  }

  function ensureMotion() {
    if (motion) return;
    motion = requestAnimationFrame(function () {
      motion = 0;
      if (!bar.hidden) paint();
    });
  }

  function paint() {
    var item = pendingForActive();
    if (item && dismissed && item.requestId === dismissed) item = null;
    if (dismissed && (!pendingForActive() || pendingForActive().requestId !== dismissed)) dismissed = "";
    if (!item) {
      bar.hidden = true;
      stopMotion();
      return;
    }
    var leftMs = Math.max(0, Number(item.fireAt) - Date.now());
    var span = delayOf();
    var ratio = span <= 0 ? 0 : Math.max(0, Math.min(1, leftMs / span));
    var leftSec = leftMs / 1000;
    var sending = leftMs <= 0;
    secsEl.textContent = sending ? "" : leftSec.toFixed(1);
    labelEl.textContent = sending ? "正在发送…" : " 秒后自动回复";
    var note = String(sessionConfig().note || "").trim();
    noteEl.hidden = !note;
    noteEl.textContent = note;
    arcEl.style.strokeDasharray = ringCirc.toFixed(2);
    arcEl.style.strokeDashoffset = (ringCirc * (1 - ratio)).toFixed(2);
    fillEl.style.transform = "scaleX(" + ratio + ")";
    bar.hidden = false;
    bar.dataset.sessionId = item.sessionId || "";
    bar.dataset.requestId = item.requestId || "";
    placeBar();
    var whole = sending ? "" : String(Math.ceil(leftSec));
    if (whole && whole !== lastWhole) {
      lastWhole = whole;
      var reduce = window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;
      if (!reduce) {
        secsEl.classList.remove("is-tick");
        void secsEl.offsetWidth;
        secsEl.classList.add("is-tick");
      }
    }
    if (sending) lastWhole = "";
    ensureMotion();
  }

  function paintMarks() {
    var ids = {};
    (snapshot.marks || []).forEach(function (id) { ids[id] = true; });
    var nodes = document.querySelectorAll("[data-linger-message-id]");
    for (var i = 0; i < nodes.length; i++) {
      var node = nodes[i];
      var id = node.getAttribute("data-linger-message-id");
      var mark = node.querySelector(":scope > .linger-busy-mark");
      if (!ids[id]) {
        if (mark) mark.remove();
        continue;
      }
      if (!mark) {
        mark = document.createElement("span");
        mark.className = "linger-busy-mark";
        mark.textContent = "代回";
        node.appendChild(mark);
      }
    }
  }

  function paintSheet() {
    if (sheet.hidden) return;
    var cfg = sessionConfig();
    if (document.activeElement !== noteInput) noteInput.value = cfg.note || "";
    if (document.activeElement !== delayInput) delayInput.value = String(shownSeconds());
    if (maxInput && document.activeElement !== maxInput) {
      maxInput.value = cfg.maxCount === 0 ? "" : String(cfg.maxCount);
      maxInput.placeholder = cfg.maxCount === 0 ? "不限" : "";
    }
    var none = sheet.querySelector("[data-unlimited]");
    if (none) none.classList.toggle("is-on", cfg.maxCount === 0);
    var picked = String(cfg.minutes || 0);
    var buttons = sheet.querySelectorAll("[data-minutes]");
    for (var i = 0; i < buttons.length; i++) {
      var el = buttons[i];
      el.classList.toggle("is-on", cfg.enabled && el.getAttribute("data-minutes") === picked);
    }
    turnOff.hidden = !cfg.enabled;
    if (sheetHold || sheetError) return;
    status.textContent = windowStatus(cfg, Date.now());
  }

  var snapGen = 0;
  var applyGen = 0;
  var sheetHold = false;
  var sheetError = false;

  function remember(next) {
    sheetError = false;
    if (next && next.enabled !== undefined && !Array.isArray(next.busyAutoPending)) {
      snapshot.busyAuto = next;
      if (Array.isArray(next.pending)) snapshot.busyAutoPending = next.pending;
      if (typeof next.delayMs === "number") snapshot.busyAutoDelayMs = next.delayMs;
    } else if (next && Array.isArray(next.busyAutoPending)) {
      snapshot = next;
    }
    paint();
    paintMarks();
    paintSheet();
    paintToolbarRemain();
    window.dispatchEvent(new CustomEvent("linger-busy-auto-state"));
  }

  function apply(body) {
    var id = snapshot.activeSessionId || "";
    if (!id) {
      status.textContent = "先打开一场会话";
      return Promise.resolve();
    }
    var nextBody = {};
    if (body) {
      for (var key in body) nextBody[key] = body[key];
    }
    nextBody.sessionId = id;
    sheetHold = true;
    status.textContent = "正在保存…";
    var mine = ++applyGen;
    snapGen++;
    return invoke("linger_busy_auto_apply", { body: nextBody }).then(function (next) {
      if (mine !== applyGen) return next;
      sheetHold = false;
      snapGen++;
      remember(next);
      return next;
    }).catch(function () {
      if (mine !== applyGen) return;
      sheetHold = false;
      sheetError = true;
      status.textContent = "没保存上";
    });
  }

  function tick() {
    var mine = ++snapGen;
    invoke("linger_busy_auto_snapshot").then(function (next) {
      if (mine !== snapGen) return;
      remember(next);
    }).catch(function () {});
  }

  skip.addEventListener("click", function () {
    var sessionId = bar.dataset.sessionId;
    var requestId = bar.dataset.requestId;
    if (!sessionId || !requestId || skipping) return;
    skipping = true;
    dismissed = requestId;
    bar.hidden = true;
    stopMotion();
    invoke("linger_busy_auto_skip", { sessionId: sessionId, requestId: requestId }).then(function () {
      skipping = false;
      tick();
    }, function () {
      skipping = false;
      dismissed = "";
      tick();
    });
  });

  sheet.addEventListener("click", function (event) {
    if (event.target === sheet) sheet.hidden = true;
  });
  card.addEventListener("click", function (event) {
    event.stopPropagation();
    var step = event.target.closest("[data-step]");
    if (step) {
      saveDelay(Number(delayInput.value) + Number(step.getAttribute("data-step")));
      return;
    }
    var unlimited = event.target.closest("[data-unlimited]");
    if (unlimited) {
      saveMax(0);
      return;
    }
    var countStep = event.target.closest("[data-count]");
    if (countStep) {
      saveMax(maxDraft() + Number(countStep.getAttribute("data-count")));
      return;
    }
    var choice = event.target.closest("[data-minutes]");
    if (!choice) return;
    var minutes = Number(choice.getAttribute("data-minutes")) || 0;
    var body = { enabled: true, note: noteInput.value || "", minutes: minutes, maxCount: maxDraft() };
    if (!minutes) body.untilManual = true;
    apply(body);
  });
  sheet.querySelector(".linger-busy-sheet__close").addEventListener("click", function () {
    sheet.hidden = true;
  });
  turnOff.addEventListener("click", function () {
    apply({ enabled: false });
  });
  delayInput.addEventListener("change", function () {
    saveDelay(delayInput.value);
  });
  maxInput.addEventListener("change", function () {
    saveMax(maxInput.value);
  });
  noteInput.addEventListener("change", function () {
    apply({ note: noteInput.value || "" });
  });

  window.lingerBusyAutoOpen = function () {
    if(window.lingerDesktopAutomation){window.lingerDesktopAutomation.openReply();return;}
    sheet.hidden = false;
    paintSheet();
    tick();
  };
  window.lingerBusyAutoStop = function () {
    return apply({ enabled: false });
  };

  window.lingerBusyAuto = {
    snapshot: function(){return snapshot;},
    refresh: tick,
    apply: function(body) {
      var mine = ++applyGen;
      snapGen++;
      return invoke("linger_busy_auto_apply", { body: body }).then(function(next) {
        // The native acknowledgement still applies to this caller, but an older
        // whole-store snapshot must not replace a newer confirmed write.
        if (mine === applyGen) {
          snapGen++;
          remember(next);
        }
        tick();
        return { ok: true, busyAuto: next };
      });
    }
  };

  setInterval(function () {
    paintSheet();
    paintToolbarRemain();
    tick();
  }, 1000);
  tick();
})();
