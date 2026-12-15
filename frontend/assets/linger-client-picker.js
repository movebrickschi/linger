/**
 * 标题栏「客户端」卡片面板：两列排列，卡片内显示厂商和终端类型。
 *
 * BaseSelect 只认扁平选项，没有组头和禁用项，所以这里单独画一个弹层，挂在 body 上，
 * 外观沿用 `base-select__*` 的类。选中值仍是扁平引擎 id，交给 `onPick`。
 * 占位项（还没接入的客户端）渲染成禁用按钮，点了不回调。
 *
 * 组的数据来自 AppShell 的 `lingerClientEngineGroupedOptions()`：
 * `[{ vendor, label, items: [{ value, label, kind, disabled }] }]`。
 *
 * 卡片上并排两枚数字：「未读 N」（有新回复还没看，附最新一条标题）与「待回复 N」。
 * 点卡片后的去向（未读直达最新那条）由 AppShell 的 `onPick` 决定，这里只回传引擎 id。
 */

let openState = null;
const recentClientsKey = "linger:client-engine-recents:v1";

const clientIcons = {
  cursor: ["cursor", false],
  grok: ["grok", false],
  "grok-bot": ["grok", false],
  chatgpt: ["openai", false],
  claude: ["claude-color", true],
  antigravity: ["antigravity-color", true],
  kiro: ["kiro-color", true],
  "kiro-ide": ["kiro-color", true]
};

/** Shared by the native DOM picker and the Vue title bar. */
export function lingerClientPickerIconProps(value) {
  const icon = clientIcons[value];
  return {
    class: "linger-client-picker__logo " + (icon ? icon[1] ? "is-color" : "is-mono" : "bx bx-desktop"),
    style: { "--client-icon": icon ? 'url("/assets/client-icons/' + icon[0] + '.svg")' : "none" },
    "aria-hidden": "true"
  };
}

/** 把分组目录摊成渲染行。纯函数，烟测直接调。 */
export function lingerClientPickerRows(groups, value) {
  const rows = [];
  for (const group of Array.isArray(groups) ? groups : []) {
    const items = Array.isArray(group && group.items) ? group.items : [];
    if (!items.length) continue;
    rows.push({ type: "group", vendor: String(group.vendor || ""), label: String(group.label || "") });
    for (const item of items) {
      rows.push({
        type: "item",
        vendor: String(group.vendor || ""),
        value: String(item.value || ""),
        label: String(item.label || item.value || ""),
        kind: String(item.kind || ""),
        disabled: !!item.disabled,
        active: !item.disabled && item.value === value
      });
    }
  }
  return rows;
}

/** Client-wide recency may cross vendor boundaries; vendor metadata stays on each card. */
export function lingerClientPickerRecentItems(groups, value, raw) {
  const items = [];
  let vendorLabel = "";
  for (const row of lingerClientPickerRows(groups, value)) {
    if (row.type === "group") vendorLabel = row.label;
    else items.push({ ...row, vendorLabel });
  }
  let stored;
  try { stored = typeof raw === "string" ? JSON.parse(raw) : raw; } catch (e) { stored = []; }
  const available = new Set(items.filter(row => !row.disabled).map(row => row.value));
  const recent = [...new Set((Array.isArray(stored) ? stored : []).filter(value => available.has(value)))];
  if (!recent.length && available.has(value)) recent.push(value);
  const order = new Map(recent.map((value, index) => [value, index]));
  items.sort((a, b) => Number(a.disabled) - Number(b.disabled)
    || (order.get(a.value) ?? recent.length) - (order.get(b.value) ?? recent.length));
  return { items, recent };
}

export function lingerCloseClientEnginePicker() {
  if (!openState) return;
  const state = openState;
  openState = null;
  if (typeof state.stopCounts === "function") state.stopCounts();
  document.removeEventListener("mousedown", state.onOutside, true);
  document.removeEventListener("keydown", state.onKey, true);
  document.removeEventListener("scroll", state.onScroll, true);
  window.removeEventListener("resize", state.close, true);
  window.removeEventListener("blur", state.close);
  if (state.el && state.el.parentNode) state.el.parentNode.removeChild(state.el);
  if (state.anchor) {
    state.anchor.setAttribute("aria-expanded", "false");
    const host = state.anchor.closest(".base-select");
    if (host) host.classList.remove("is-open");
  }
}

function focusItem(list, delta, edge) {
  const items = Array.from(list.querySelectorAll("button.linger-client-picker__item:not([disabled])"));
  if (!items.length) return;
  const at = items.indexOf(document.activeElement);
  const next = edge === "first" ? 0 : edge === "last" ? items.length - 1 : at < 0 ? 0 : (at + delta + items.length) % items.length;
  items[next].focus();
}

/**
 * 一个客户端的未读摘要。AppShell 传 `{ count, latestId, latestTitle }`，也接受裸数字。
 * 未读与「待回复」分开：未读 = 有新回复还没看，待回复 = 运行状态 waitingUser。
 */
export function lingerClientPickerUnreadOf(unread, value) {
  const entry = unread && typeof unread === "object" ? unread[value] : null;
  const object = entry && typeof entry === "object" ? entry : {};
  const raw = Number(entry && typeof entry === "object" ? entry.count : entry);
  const count = Number.isFinite(raw) ? Math.max(0, Math.floor(raw)) : 0;
  return {
    count,
    latestId: count ? String(object.latestId || "") : "",
    latestTitle: count ? String(object.latestTitle || object.latestId || "") : ""
  };
}

/** `{ waiting, unread }` 或旧版扁平的待回复表。旧版调用不带未读，沿用上一次的未读表。 */
function pickerTables(counts, fallbackUnread) {
  if (counts && typeof counts === "object" && counts.waiting && typeof counts.waiting === "object") {
    return { waiting: counts.waiting, unread: counts.unread && typeof counts.unread === "object" ? counts.unread : {} };
  }
  return { waiting: counts && typeof counts === "object" ? counts : {}, unread: fallbackUnread || {} };
}

/** Update in place: a status push must not steal keyboard focus or reorder cards. */
export function lingerUpdateClientEnginePickerCounts(counts) {
  if (!openState) return;
  const tables = pickerTables(counts, openState.unread);
  openState.unread = tables.unread;
  let unreadClients = 0;
  for (const btn of openState.el.querySelectorAll("button[data-value]")) {
    if (btn.disabled) continue;
    const raw = Number(tables.waiting[btn.dataset.value]);
    const count = Number.isFinite(raw) ? Math.max(0, Math.floor(raw)) : 0;
    const badge = btn.querySelector(".linger-client-picker__count");
    badge.textContent = "待回复 " + count;
    badge.hidden = count === 0;
    badge.classList.toggle("has-waiting", count > 0);
    const unread = lingerClientPickerUnreadOf(tables.unread, btn.dataset.value);
    if (unread.count) unreadClients++;
    const unreadBadge = btn.querySelector(".linger-client-picker__unread");
    unreadBadge.querySelector(".linger-client-picker__unread-text").textContent = "未读 " + unread.count;
    unreadBadge.hidden = unread.count === 0;
    btn.querySelector(".linger-client-picker__badges").hidden = count === 0 && unread.count === 0;
    const latest = btn.querySelector(".linger-client-picker__latest");
    latest.textContent = unread.count ? "最新：" + unread.latestTitle : "";
    latest.title = unread.count ? unread.latestTitle : "";
    latest.hidden = unread.count === 0;
    btn.classList.toggle("has-unread", unread.count > 0);
    btn.setAttribute("aria-label", btn.querySelector(".linger-client-picker__name").textContent
      + (unread.count ? "，" + unread.count + " 条未读回复，最新：" + unread.latestTitle : "")
      + "，" + count + " 个会话等待回复");
  }
  const hint = openState.el.querySelector(".linger-client-picker__heading > span");
  if (hint) {
    hint.textContent = unreadClients ? unreadClients + " 个客户端有新回复" : "最近使用的客户端优先显示";
    hint.classList.toggle("has-unread", unreadClients > 0);
  }
  openState.position();
}

export function lingerOpenClientEnginePicker(anchor, opts) {
  const reopen = openState && openState.anchor === anchor;
  lingerCloseClientEnginePicker();
  if (reopen || !anchor) return;
  const options = opts || {};
  let storedRecent;
  try { storedRecent = localStorage.getItem(recentClientsKey); } catch (e) { /* Private storage. */ }
  const { items: rows, recent } = lingerClientPickerRecentItems(options.groups, options.value, storedRecent);
  const el = document.createElement("div");
  el.className = "base-select__dropdown linger-client-picker__dropdown";
  const heading = document.createElement("div");
  heading.className = "linger-client-picker__heading";
  const title = document.createElement("strong");
  title.textContent = "切换客户端";
  const hint = document.createElement("span");
  hint.textContent = "最近使用的客户端优先显示";
  heading.append(title, hint);
  const list = document.createElement("div");
  list.className = "linger-client-picker__list";
  list.setAttribute("role", "listbox");
  list.setAttribute("aria-label", "客户端");
  const manage = document.createElement("button");
  manage.type = "button";
  manage.className = "linger-client-picker__manage";
  manage.textContent = "管理客户端";
  manage.addEventListener("click", () => {
    lingerCloseClientEnginePicker();
    anchor.focus();
    window.__lingerSettingsTab = "client-inventory";
    window.dispatchEvent(new CustomEvent("linger:open-settings"));
  });
  el.append(heading, list, manage);
  for (const row of rows) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "base-select__option linger-client-picker__item" + (row.active ? " is-active" : "") + (row.disabled ? " is-disabled" : "");
    btn.setAttribute("role", "option");
    btn.setAttribute("aria-selected", row.active ? "true" : "false");
    btn.dataset.value = row.value;
    btn.dataset.vendor = row.vendor;
    const mark = document.createElement("span");
    mark.className = "linger-client-picker__mark";
    mark.setAttribute("aria-hidden", "true");
    const iconProps = lingerClientPickerIconProps(row.value);
    const logo = document.createElement("span");
    logo.className = iconProps.class;
    logo.style.setProperty("--client-icon", iconProps.style["--client-icon"]);
    mark.appendChild(logo);
    const text = document.createElement("span");
    text.className = "linger-client-picker__text";
    const name = document.createElement("span");
    name.className = "linger-client-picker__name";
    name.textContent = row.label;
    const kind = document.createElement("span");
    kind.className = "linger-client-picker__kind";
    kind.textContent = row.vendorLabel + " · " + row.kind;
    text.append(name, kind);
    if (!row.disabled) {
      // 数字由 lingerUpdateClientEnginePickerCounts 填，首开与状态推送走同一条路。
      const badges = document.createElement("span");
      badges.className = "linger-client-picker__badges";
      const unread = document.createElement("span");
      unread.className = "linger-client-picker__unread";
      const unreadDot = document.createElement("span");
      unreadDot.className = "linger-client-picker__unread-dot";
      unreadDot.setAttribute("aria-hidden", "true");
      const unreadText = document.createElement("span");
      unreadText.className = "linger-client-picker__unread-text";
      unread.append(unreadDot, unreadText);
      unread.hidden = true;
      const count = document.createElement("span");
      count.className = "linger-client-picker__count";
      count.hidden = true;
      badges.append(unread, count);
      badges.hidden = true;
      const latest = document.createElement("span");
      latest.className = "linger-client-picker__latest";
      latest.hidden = true;
      text.append(badges, latest);
    }
    const status = document.createElement("span");
    status.className = "linger-client-picker__status";
    status.textContent = row.disabled ? "未接入" : row.active ? "✓" : "";
    if (row.active) status.setAttribute("aria-label", "当前客户端");
    btn.append(mark, text, status);
    if (row.disabled) {
      btn.disabled = true;
      btn.setAttribute("aria-disabled", "true");
      btn.title = row.label + " 还没有接入";
    } else {
      btn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        try {
          localStorage.setItem(recentClientsKey, JSON.stringify([row.value, ...recent.filter(value => value !== row.value)]));
        } catch (e) { /* Keep selection usable without persistent storage. */ }
        lingerCloseClientEnginePicker();
        anchor.focus();
        if (typeof options.onPick === "function") options.onPick(row.value);
      });
    }
    list.appendChild(btn);
  }
  el.style.position = "fixed";
  document.body.appendChild(el);
  const rect = anchor.getBoundingClientRect();
  const gap = 8;
  const below = window.innerHeight - rect.bottom - gap * 2;
  const above = rect.top - gap * 2;
  const upwards = el.offsetHeight > below && above > below;
  el.style.maxHeight = Math.max(0, upwards ? above : below) + "px";
  const width = el.offsetWidth;
  const left = Math.max(gap, Math.min(rect.left, window.innerWidth - width - gap));
  const position = () => {
    el.style.top = Math.round(upwards ? rect.top - el.offsetHeight - gap : rect.bottom + gap) + "px";
  };
  position();
  el.style.left = Math.round(left) + "px";
  anchor.setAttribute("aria-expanded", "true");
  const host = anchor.closest(".base-select");
  if (host) host.classList.add("is-open");
  const state = {
    el,
    anchor,
    position,
    close: () => lingerCloseClientEnginePicker(),
    onOutside: (ev) => {
      if (el.contains(ev.target) || anchor.contains(ev.target)) return;
      lingerCloseClientEnginePicker();
    },
    onKey: (ev) => {
      if (ev.key === "Escape") {
        ev.preventDefault();
        lingerCloseClientEnginePicker();
        anchor.focus();
      } else if (["ArrowDown", "ArrowUp", "ArrowLeft", "ArrowRight", "Home", "End"].includes(ev.key)) {
        ev.preventDefault();
        const columns = getComputedStyle(list).gridTemplateColumns.split(" ").length;
        const delta = ev.key === "ArrowDown" ? columns : ev.key === "ArrowUp" ? -columns : ev.key === "ArrowLeft" ? -1 : 1;
        focusItem(list, delta, ev.key === "Home" ? "first" : ev.key === "End" ? "last" : "");
      } else if (ev.key === "Tab") {
        if (list.contains(document.activeElement) && !ev.shiftKey) {
          ev.preventDefault();
          manage.focus();
          return;
        }
        if (document.activeElement === manage && ev.shiftKey) {
          ev.preventDefault();
          focusItem(list, 0, "last");
          return;
        }
        // Focus is on a portalled option; return to the trigger before native tabbing.
        lingerCloseClientEnginePicker();
        anchor.focus();
      }
    },
    onScroll: (ev) => {
      if (el.contains(ev.target)) return;
      const current = anchor.getBoundingClientRect();
      if (current.top !== rect.top || current.left !== rect.left) lingerCloseClientEnginePicker();
    }
  };
  openState = state;
  lingerUpdateClientEnginePickerCounts({ waiting: options.counts || {}, unread: options.unread || {} });
  if (typeof options.subscribeCounts === "function") {
    state.stopCounts = options.subscribeCounts(lingerUpdateClientEnginePickerCounts);
  }
  document.addEventListener("mousedown", state.onOutside, true);
  document.addEventListener("keydown", state.onKey, true);
  document.addEventListener("scroll", state.onScroll, true);
  window.addEventListener("resize", state.close, true);
  window.addEventListener("blur", state.close);
  const active = el.querySelector(".linger-client-picker__item.is-active") || el.querySelector("button.linger-client-picker__item:not([disabled])");
  if (active) active.focus();
}
