/* 标题栏额度圆环。按 linger:client-engine 只画当前客户端。 */
(function () {
  if (window.__lingerQuotaInstalled) return;
  window.__lingerQuotaInstalled = true;

  var SVG = "http://www.w3.org/2000/svg";
  var RING = 2 * Math.PI * 8;
  var root = document.createElement("div");
  root.className = "linger-quota";
  root.hidden = true;

  function invoke() {
    var internals = window.__TAURI_INTERNALS__;
    if (!internals || typeof internals.invoke !== "function") {
      return Promise.reject(new Error("no invoke"));
    }
    return internals.invoke("linger_account_quota", {});
  }

  function el(tag, className, value) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (value != null) node.textContent = value;
    return node;
  }

  function ring(percent, broken) {
    var svg = document.createElementNS(SVG, "svg");
    svg.setAttribute("viewBox", "0 0 22 22");
    svg.setAttribute("width", "22");
    svg.setAttribute("height", "22");
    svg.setAttribute("aria-hidden", "true");
    var track = document.createElementNS(SVG, "circle");
    track.setAttribute("class", "linger-quota__ring-track");
    track.setAttribute("cx", "11");
    track.setAttribute("cy", "11");
    track.setAttribute("r", "8");
    svg.appendChild(track);
    if (broken || percent == null) {
      var dash = document.createElementNS(SVG, "line");
      dash.setAttribute("class", "linger-quota__ring-dash");
      dash.setAttribute("x1", "7");
      dash.setAttribute("y1", "11");
      dash.setAttribute("x2", "15");
      dash.setAttribute("y2", "11");
      svg.appendChild(dash);
      return svg;
    }
    var arc = document.createElementNS(SVG, "circle");
    arc.setAttribute("class", "linger-quota__ring-arc");
    arc.setAttribute("cx", "11");
    arc.setAttribute("cy", "11");
    arc.setAttribute("r", "8");
    var p = Math.max(0, Math.min(100, percent));
    arc.setAttribute("stroke-dasharray", RING.toFixed(2));
    arc.setAttribute("stroke-dashoffset", (RING * (1 - p / 100)).toFixed(2));
    svg.appendChild(arc);
    return svg;
  }

  // Presentation only: keep the original model IDs for selection and the ring.
  function antigravityQuotaModels(models) {
    var groups = new Map();
    (models || []).forEach(function (model) {
      var label = String(model.label || model.id || "");
      var base = label.replace(/\s*\((?:low|medium|high)\)\s*$/i, "").trim();
      var group = groups.get(base);
      if (group) group.push(model);
      else groups.set(base, [model]);
    });
    var rows = [];
    groups.forEach(function (group, label) {
      var first = group[0];
      var same = group.length === 1 || group.every(function (model) {
        return Number.isFinite(first.usedPercent) && first.resetsAt > 0 &&
          model.usedPercent === first.usedPercent && model.resetsAt === first.resetsAt;
      });
      if (same) rows.push(Object.assign({}, first, { label: label }));
      else rows.push.apply(rows, group);
    });
    return rows;
  }

  function antigravityResetIn(resetsAt) {
    if (!Number.isFinite(resetsAt)) return "";
    var minutes = Math.floor((resetsAt * 1000 - Date.now()) / 60000);
    if (minutes < 0) return "重置后等待刷新";
    if (!minutes) return "即将重置";
    var days = Math.floor(minutes / 1440);
    var hours = Math.floor(minutes / 60) % 24;
    var rest = minutes % 60;
    return (days ? days + " 天 " + hours + " 小时" : (hours ? hours + " 小时 " : "") + rest + " 分钟") + "后重置";
  }

  function clientEngine() {
    try {
      var raw = localStorage.getItem("linger:client-engine") || "";
      raw = String(raw).trim().toLowerCase();
      if (raw === "grok" || raw === "grok-bot" || raw === "cursor" || raw === "chatgpt" || raw === "claude" || raw === "kiro" || raw === "antigravity") return raw;
    } catch (e) {}
    return "cursor";
  }

  function toneOf(percent, error) {
    if (error) return "linger-quota--error";
    if (percent == null) return "";
    if (percent >= 100) return "linger-quota--full";
    if (percent >= 80) return "linger-quota--high";
    return "";
  }

  function pad2(n) {
    return (n < 10 ? "0" : "") + n;
  }

  // Grok 周期带 6 位小数秒，多出来的位会让 Date 解析失败。
  function parseStamp(iso) {
    if (iso == null || iso === "") return null;
    var text = String(iso).trim().replace(/(\d{2}:\d{2}:\d{2})\.(\d{3})\d+/, "$1.$2");
    var date = new Date(text);
    if (Number.isNaN(date.getTime())) return null;
    return date;
  }

  function minuteText(date) {
    return date.getFullYear() + "-" + pad2(date.getMonth() + 1) + "-" + pad2(date.getDate())
      + " " + pad2(date.getHours()) + ":" + pad2(date.getMinutes());
  }

  function stamp(iso) {
    var date = parseStamp(iso);
    if (!date) return iso ? String(iso) : "";
    return minuteText(date);
  }

  function clock(ms) {
    if (!ms) return "";
    var date = new Date(ms);
    if (Number.isNaN(date.getTime())) return "";
    return minuteText(date);
  }

  function row(label, value) {
    var line = el("div", "linger-quota__row");
    line.appendChild(el("span", "", label));
    line.appendChild(el("span", "", value));
    return line;
  }

  function quotaText(percent, used, limit) {
    var text = percent == null ? "—" : percent + "%";
    if (used != null && limit != null) text += " · " + used + "/" + limit;
    return text;
  }

  function periodLabel(token) {
    if (!token) return "";
    var t = String(token).toUpperCase();
    if (t.indexOf("WEEK") >= 0) return "Weekly";
    if (t.indexOf("MONTH") >= 0) return "Monthly";
    if (t.indexOf("DAY") >= 0 || t.indexOf("DAI") >= 0) return "Daily";
    return "";
  }

  function grokPlanLabel(plan) {
    if (!plan) return "";
    if (plan === "GrokBuild") return "Grok Build";
    return plan;
  }

  function overageText(used, cap) {
    var usedOn = used != null && used !== 0;
    var capOn = cap != null && cap !== 0;
    if (!usedOn && !capOn) return "";
    if (cap == null) return String(used);
    return (used == null ? 0 : used) + " / " + cap;
  }

  function emptyQuota(who) {
    return {
      aria: who + " quota",
      percent: null,
      broken: true,
      tone: "",
      who: who,
      rows: [["额度", "暂无"]],
      notes: [],
      times: [],
      error: ""
    };
  }

  function pickNearestQuotaWindow(windows) {
    var best = null;
    (windows || []).forEach(function (w, index) {
      if (!w || typeof w.usedPercent !== "number" || !Number.isFinite(w.usedPercent)) return;
      var mins = typeof w.windowDurationMins === "number" && Number.isFinite(w.windowDurationMins) && w.windowDurationMins > 0
        ? w.windowDurationMins : Infinity;
      var reset = typeof w.resetsAt === "number" && Number.isFinite(w.resetsAt) && w.resetsAt > 0
        ? w.resetsAt : Infinity;
      var candidate = {
        window: w,
        percent: Math.max(0, Math.min(100, w.usedPercent)),
        mins: mins,
        reset: reset,
        index: index
      };
      if (!best
        || candidate.mins < best.mins
        || (candidate.mins === best.mins && candidate.reset < best.reset)
        || (candidate.mins === best.mins && candidate.reset === best.reset && candidate.index < best.index)) {
        best = candidate;
      }
    });
    return best;
  }

  function quotaView(engine, q) {
    if (engine === "chatgpt") {
      var c = q.chatgpt || {};
      if (c.authMode === "apiKey") return {
        aria: "ChatGPT API Key 计费状态", summary: "API Key", percent: null, broken: true,
        tone: toneOf(null, c.error), who: "ChatGPT · API Key",
        rows: [["计费", "按量计费"], ["额度", "客户端未提供"]],
        notes: [c.quotaNote || "API 余额与用量请在服务商控制台查看"],
        times: c.updatedAt ? ["刷新于 " + clock(c.updatedAt)] : [], error: c.error || ""
      };
      var rows = [];
      var windows = [c.primary, c.secondary];
      windows.forEach(function (w, index) {
        if (!w) return;
        var mins = w.windowDurationMins;
        var label = mins === 10080 ? "每周" : mins === 300 ? "5 小时"
          : mins >= 60 && mins % 60 === 0 ? (mins / 60) + " 小时"
          : mins > 0 ? mins + " 分钟" : index === 0 ? "当前周期" : "长期周期";
        var percent = typeof w.usedPercent === "number" && Number.isFinite(w.usedPercent)
          ? Math.max(0, Math.min(100, w.usedPercent)) : null;
        rows.push([label + "已用", percent == null ? "—" : percent + "%"]);
        if (w.resetsAt) rows.push([label + "重置", clock(w.resetsAt * 1000)]);
      });
      var nearest = pickNearestQuotaWindow(windows);
      var percent = nearest ? nearest.percent : null;
      return {
        aria: "ChatGPT Work quota",
        percent: percent,
        broken: percent == null,
        tone: toneOf(percent, c.error),
        who: [c.email, c.plan].filter(Boolean).join(" · ") || "ChatGPT Work",
        rows: rows.length ? rows : [["额度", "暂无"]],
        notes: c.error && percent != null ? ["上次成功读取的数据"] : [],
        times: c.updatedAt ? ["刷新于 " + clock(c.updatedAt)] : [],
        error: c.error || ""
      };
    }
    if (engine === "claude") return emptyQuota("Claude");
    if (engine === "kiro" || engine === "antigravity") {
      var a = q[engine] || {};
      var rows = [], percent = null;
      var usageGroups = engine === "antigravity" && Array.isArray(a.usageGroups) ? a.usageGroups : null;
      if (engine === "kiro") {
        percent = typeof a.usedPercent === "number" ? a.usedPercent : null;
        rows.push(["Credits 已用", a.used != null && a.limit != null ? a.used + " / " + a.limit : "—"]);
        if (a.resetsAtLabel) rows.push(["重置", a.resetsAtLabel]);
      } else if (usageGroups) {
        percent = Number.isFinite(a.usedPercent) ? a.usedPercent : null;
      } else {
        antigravityQuotaModels(a.models).forEach(function (m) {
          rows.push([m.label + " 已用", typeof m.usedPercent === "number" ? Math.round(m.usedPercent * 10) / 10 + "%" : "—"]);
          if (m.resetsAt) rows.push([m.label + " 重置", clock(m.resetsAt * 1000)]);
        });
        (a.models || []).forEach(function (m) {
          if (m.id === a.model && typeof m.usedPercent === "number") percent = m.usedPercent;
        });
      }
      var antigravityEnvManaged = engine === "antigravity" && !!a.error;
      var notes = a.error && a.updatedAt ? ["上次成功读取的数据"] : [];
      if (antigravityEnvManaged) notes.push("请在右上角环境检测中查看并修复");
      return { aria: (engine === "kiro" ? "Kiro CLI" : "Antigravity") + " quota", percent: percent,
        broken: percent == null, tone: toneOf(percent, antigravityEnvManaged ? "" : a.error), who: a.plan || (engine === "kiro" ? "Kiro CLI" : "Antigravity"),
        rows: rows.length ? rows : [["额度", "暂无可读取数据"]], usageGroups: usageGroups, notes: notes,
        times: a.updatedAt ? ["刷新于 " + clock(a.updatedAt)] : [], error: antigravityEnvManaged ? "" : (a.error || "") };
    }
    if (engine === "grok") {
      var percent = q.grokPercent;
      var whoBits = [];
      if (q.grokEmail) whoBits.push(q.grokEmail);
      var planLabel = grokPlanLabel(q.grokPlan);
      if (planLabel) whoBits.push(planLabel);
      var rows = [["Usage", quotaText(q.grokPercent, q.grokUsed, q.grokLimit)]];
      var period = periodLabel(q.grokPeriod);
      if (period) rows.push(["Period", period]);
      var over = overageText(q.grokOnDemandUsed, q.grokOnDemandCap);
      if (over) rows.push(["Overage", over]);
      var cycle =
        stamp(q.grokCycleStart) && stamp(q.grokCycleEnd)
          ? stamp(q.grokCycleStart) + " – " + stamp(q.grokCycleEnd)
          : "";
      var refreshed = clock(q.updatedAt);
      var timeBits = [];
      if (cycle) timeBits.push("billing " + cycle);
      if (refreshed) timeBits.push("refreshed " + refreshed);
      return {
        aria: "Grok CLI quota",
        percent: percent,
        broken: percent == null,
        tone: toneOf(percent, q.grokError),
        who: whoBits.join(" · ") || "Grok CLI",
        rows: rows,
        notes: [],
        times: timeBits.length ? timeBits : ["not refreshed"],
        error: q.grokError || ""
      };
    }
    var botMode = engine === "grok-bot";
    var percent = botMode ? q.botPercent : q.percent;
    var who = [];
    var rows = [];
    var notes = [];
    if (botMode) {
      if (q.botEmail) who.push(q.botEmail);
      else if (q.email) who.push(q.email);
      if (q.botAccountId) who.push(q.botAccountId);
      rows.push(["Bot", q.botPercent == null ? "—" : q.botPercent + "%"]);
      if (q.botResetAt) rows.push(["Reset", stamp(q.botResetAt)]);
      else if (q.botPeriodStart) notes.push("Bot period from " + stamp(q.botPeriodStart));
      if (q.botPercent == null && !q.botError) notes.push("No Bot included quota on this account");
    } else {
      if (q.email) who.push(q.email);
      if (q.plan) who.push(q.plan);
      rows.push(["Plan", quotaText(q.percent, q.used, q.limit)]);
      rows.push(["Auto", q.autoPercent == null ? "—" : q.autoPercent + "%"]);
      rows.push(["API", q.apiPercent == null ? "—" : q.apiPercent + "%"]);
      if (q.onDemandUsed) rows.push(["Overage", String(q.onDemandUsed)]);
    }
    var cycle =
      stamp(q.cycleStart) && stamp(q.cycleEnd)
        ? stamp(q.cycleStart) + " – " + stamp(q.cycleEnd)
        : "";
    var refreshed = clock(q.updatedAt);
    var timeBits = [];
    if (cycle && !botMode) timeBits.push("billing " + cycle);
    if (refreshed) timeBits.push("refreshed " + refreshed);
    return {
      aria: botMode ? "Grok Bot quota" : "Cursor quota",
      percent: percent,
      broken: percent == null,
      tone: toneOf(percent, botMode ? q.botError : q.error),
      who: who.join(" · ") || (botMode ? "Grok Bot" : "current account"),
      rows: rows,
      notes: notes,
      times: timeBits.length ? timeBits : ["not refreshed"],
      error: (botMode ? q.botError : q.error) || ""
    };
  }

  window.__lingerQuotaView = quotaView;
  window.__lingerUpdateQuota = function (q) {
    if (q) paint(q);
  };

  var quotaOpen = false;
  var accounts = window.lingerClientAccounts?.create({
    desktop: true,
    request(request) { return window.__TAURI_INTERNALS__.invoke("linger_client_accounts", { request }); },
    focus() {
      (root.querySelector(".linger-client-accounts-entry") || root.querySelector(".linger-quota__btn"))?.focus({ preventScroll: true });
    }
  });
  var paintedEngine = "";
  var lastQuota = null;
  var paintKey = "";
  var reset = window.lingerChatgptReset?.create({
    request(action, args) {
      return window.__TAURI_INTERNALS__.invoke("linger_chatgpt_reset_credit", { payload: { action, ...args } });
    },
    focus() { root.querySelector(".linger-quota__btn")?.focus({ preventScroll: true }); },
    openUsage(url) { window.__TAURI_INTERNALS__.invoke("open_external", { url }).catch(() => {}); },
  });
  var popObserver = typeof ResizeObserver === "function" ? new ResizeObserver(placePop) : null;

  function paint(q, local) {
    q = q || { error: "" };
    lastQuota = q;
    var engine = clientEngine();
    if (engine !== paintedEngine) {
      quotaOpen = false;
      accounts?.close();
      root.removeAttribute("data-usage-preview-dismissed");
      paintedEngine = engine;
    }
    var chatgpt = engine === "chatgpt" ? q.chatgpt : null;
    var interactive = engine === "chatgpt" && (accounts || chatgpt?.authMode === "chatgpt");
    reset?.update(chatgpt);
    if (!interactive) quotaOpen = false;
    if (!local) {
      window.__lingerQuotaSnapshot = q;
      window.dispatchEvent(new CustomEvent("linger:quota-state", { detail: q }));
    }
    var key = JSON.stringify([engine, quotaOpen, q]);
    if (key === paintKey) return;
    paintKey = key;
    var focused = root.contains?.(document.activeElement) ? document.activeElement : null;
    var scrollTop = quotaOpen ? root.querySelector(".linger-chatgpt-usage-popover")?.scrollTop : 0;
    popObserver?.disconnect();
    root.replaceChildren();
    root.className = "linger-quota";
    if (quotaOpen) root.classList.add("is-open");
    root.hidden = false;
    var view = quotaView(engine, q);
    if (view.tone) root.classList.add(view.tone);
    var btn = el("button", "linger-quota__btn");
    btn.type = "button";
    // Keep usage-based warning thresholds; the label and arc show what remains.
    var remaining = typeof view.percent === "number" && Number.isFinite(view.percent)
      ? 100 - Math.max(0, Math.min(100, view.percent)) : null;
    var summary = view.summary || (remaining == null ? "额度 —" : "剩余 " + (Math.round(remaining * 10) / 10) + "%");
    btn.setAttribute("aria-label", view.aria + "，" + summary);
    if (interactive) {
      btn.setAttribute("aria-expanded", String(quotaOpen));
      btn.setAttribute("aria-controls", "linger-chatgpt-quota-panel");
      btn.addEventListener("click", function () {
        quotaOpen = !quotaOpen;
        root.toggleAttribute("data-usage-preview-dismissed", !quotaOpen);
        paint(lastQuota, true);
        root.querySelector(".linger-quota__btn").focus({ preventScroll: true });
      });
    }
    btn.appendChild(ring(remaining, view.broken));
    btn.appendChild(el("span", "linger-quota__summary", summary));
    root.appendChild(btn);
    var pop = el("div", "linger-quota__pop");
    pop.setAttribute("role", quotaOpen ? "region" : "tooltip");
    if (interactive) {
      pop.id = "linger-chatgpt-quota-panel";
      if (quotaOpen) pop.setAttribute("aria-label", "ChatGPT 额度与账号");
    }
    if (engine === "chatgpt" && window.lingerChatgptReset?.renderUsage) {
      window.lingerChatgptReset.renderUsage(pop, chatgpt || {}, { preview: !quotaOpen });
    } else {
      pop.appendChild(el("div", "linger-quota__who", view.who));
      if (view.usageGroups?.length) {
        view.usageGroups.forEach(function (group) {
          var section = el("div", "linger-quota__usage-group");
          section.appendChild(el("div", "linger-quota__who", group.label));
          group.buckets.forEach(function (bucket) {
            var remaining = Number.isFinite(bucket.usedPercent) ? Math.round((100 - bucket.usedPercent) * 10) / 10 + "%" : "";
            section.appendChild(row(bucket.label, remaining ? "剩余 " + remaining : "—"));
            var countdown = antigravityResetIn(bucket.resetsAt);
            if (countdown) section.appendChild(el("div", "linger-quota__reset", countdown));
          });
          pop.appendChild(section);
        });
      } else {
        view.rows.forEach(function (pair) { pop.appendChild(row(pair[0], pair[1])); });
      }
      view.notes.forEach(function (note) {
        pop.appendChild(el("div", "linger-quota__time", note));
      });
      (view.times || []).forEach(function (line) {
        pop.appendChild(el("div", "linger-quota__time", line));
      });
      if (view.error) pop.appendChild(el("div", "linger-quota__err", view.error));
      if (interactive && !quotaOpen && Number.isSafeInteger(chatgpt?.rateLimitResetCredits?.availableCount)) {
        pop.appendChild(row("重置卡", chatgpt.rateLimitResetCredits.availableCount + " 张可用"));
      }
    }
    if (interactive && quotaOpen) {
      if (chatgpt?.authMode === "chatgpt") reset?.show(pop);
      accounts?.appendButton(pop);
    }
    root.appendChild(pop);
    if (focused) {
      (focused.isConnected ? focused : btn).focus({ preventScroll: true });
    }
    placePop();
    if (scrollTop) pop.scrollTop = scrollTop;
    if (quotaOpen) popObserver?.observe(pop);
  }

  function placePop() {
    var pop = root.querySelector(".linger-quota__pop");
    var btn = root.querySelector(".linger-quota__btn");
    if (!pop || !btn) return;
    var shown = getComputedStyle(pop).display !== "none";
    if (!shown) {
      pop.style.display = "block";
      pop.style.visibility = "hidden";
    }
    var rect = btn.getBoundingClientRect();
    var width = pop.offsetWidth;
    var height = pop.offsetHeight;
    var left = rect.left;
    var top = rect.bottom + 6;
    if (left + width > window.innerWidth - 8) left = window.innerWidth - 8 - width;
    if (left < 8) left = 8;
    if (pop.classList.contains("linger-chatgpt-usage-popover")) {
      var contentHeight = pop.scrollHeight + height - pop.clientHeight;
      var below = Math.max(0, window.innerHeight - 8 - top);
      var above = Math.max(0, rect.top - 14);
      var showAbove = contentHeight > below && above > below;
      var space = showAbove ? above : below;
      pop.style.maxHeight = Math.floor(space) + "px";
      pop.classList.toggle("is-height-limited", contentHeight > space);
      pop.classList.toggle("is-above", showAbove);
      if (showAbove) top = rect.top - 6 - pop.offsetHeight;
    } else if (top + height > window.innerHeight - 8 && rect.top - 6 - height >= 8) {
      top = rect.top - 6 - height;
    }
    pop.style.top = Math.round(top) + "px";
    pop.style.left = Math.round(left) + "px";
    if (!shown) {
      pop.style.display = "";
      pop.style.visibility = "";
    }
  }

  function mount() {
    var host = document.querySelector(".linger-client-quota");
    if (!host) return false;
    if (root.parentNode !== host) host.insertBefore(root, host.firstChild);
    return true;
  }

  var lastEngine = clientEngine();
  function tick() {
    if (!mount()) return;
    var eng = clientEngine();
    if (eng !== lastEngine) {
      lastEngine = eng;
    }
    invoke().then(paint).catch(function () {
      paint({ error: "quota unavailable", grokError: "quota unavailable", updatedAt: 1 });
    });
  }

  root.addEventListener("mouseenter", function () {
    root.removeAttribute("data-usage-preview-dismissed");
    placePop();
  });
  root.addEventListener("focusout", function (event) {
    if (event.relatedTarget && !root.contains(event.relatedTarget)) {
      root.removeAttribute("data-usage-preview-dismissed");
    }
  });
  root.addEventListener("focusin", placePop);
  window.addEventListener("resize", placePop);

  if (window.__lingerQuotaSmoke) return;

  document.addEventListener("pointerdown", function (event) {
    if (quotaOpen && !root.contains(event.target) && !event.target.closest?.(".linger-reset-dialog, .linger-client-accounts")) {
      quotaOpen = false;
      root.setAttribute("data-usage-preview-dismissed", "");
      paint(lastQuota, true);
    }
  });
  root.addEventListener("keydown", function (event) {
    if (event.key !== "Escape" || paintedEngine !== "chatgpt") return;
    root.setAttribute("data-usage-preview-dismissed", "");
    if (!quotaOpen) return;
    quotaOpen = false;
    paint(lastQuota, true);
  });

  function tryMount() {
    if (mount()) {
      tick();
      return true;
    }
    return false;
  }

  tick();
  setInterval(tick, 6000);
  window.addEventListener("storage", function (ev) {
    if (ev && ev.key === "linger:client-engine") tick();
  });
  window.addEventListener("linger:quota-refresh", tick);
  // Same-tab engine switches write localStorage without a storage event — poll lightly.
  setInterval(function () {
    if (clientEngine() !== lastEngine) tick();
  }, 1000);
  var tries = 0;
  var timer = setInterval(function () {
    tries += 1;
    if (tryMount() || tries > 40) clearInterval(timer);
  }, 200);
})();
