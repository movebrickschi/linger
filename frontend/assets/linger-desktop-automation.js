/* Desktop adapter for the shared execution dialog. Native gates own all sends. */
(() => {
  'use strict';
  if (!window.__TAURI_INTERNALS__?.invoke || window.lingerDesktopAutomation) return;
  const invoke = (name, args = {}) => window.__TAURI_INTERNALS__.invoke(name, args);
  const transitions = new Map();
  let todos = {};
  let owner, header, current = {}, goals = [], refreshVersion = 0, backgroundRefresh = null, policyAt = 0;
  const snapshot = () => window.lingerBusyAuto?.snapshot() || {};
  const activeGoal = id => [...goals].reverse().find(v => v.sessionId === id);
  async function invokeWithDeadline(name, args, waitMs = 10000, timeoutMessage = '读取会话状态超时，请稍后重试。') {
    let timer;
    const deadline = new Promise((_, reject) => {
      timer = setTimeout(() => reject(Error(timeoutMessage)), waitMs);
    });
    try { return await Promise.race([invoke(name, args), deadline]); }
    finally { clearTimeout(timer); }
  }
  function mode() {
    const id = current.sessionId, g = activeGoal(id)?.goal;
    if (g?.mode === 'unattended' && !['completed', 'cancelled'].includes(g.phase)) return 'goal';
    const e = snapshot().busyAuto?.sessions?.[id];
    return e?.enabled && (!e.untilMs || e.untilMs > Date.now()) && (!g || g.mode === 'auto_reply') ? 'reply' : 'off';
  }
  function readReply() {
    const auto = snapshot().busyAuto || {}, e = auto.sessions?.[current.sessionId];
    const value = e || { enabled: false, note: auto.note || '', minutes: 0, delayMs: 2000, maxCount: 3 };
    const left = value.untilMs - Date.now();
    return { ...value, mode: mode(), used: Number(auto.sent?.[current.sessionId]?.used) || 0,
      status: value.untilMs ? left > 0 ? '剩余 ' + Math.ceil(left / 60000) + ' 分钟' : '已到停止时间' : '已启用，直到手动停止' };
  }
  function showError(error) {
    const el = owner?.root.querySelector('#busy-mode-error');
    const message=String(error?.message || error).replace(/^Error: /, '');
    if (el) el.textContent=message;
    if (!owner?.chatAutomation?.isOpen()) window.lingerInteractions?.notify(message, 'error', { surface: owner?.root });
  }
  async function prepareReply(id, context, assertCurrent) {
    let status = await invokeWithDeadline('session_autonomy_request', { request: { action: 'status', sessionId: id } });
    assertCurrent();
    let view = [...(status.goals || [])].reverse().find(v => v.sessionId === id);
    if (!status.available) throw Error(status.error || '自动执行服务不可用，请稍后重试');
    if (!view) return;
    const goalId = view.goal.id;
    if (view.goal.mode !== 'auto_reply') {
      transitions.set(id, '正在切换：等待原执行停止'); context.chatAutomation.refreshState();
      // The host may still commit after a timeout. Keep the draft and wait
      // for a deliberate retry, which starts by re-reading the goal.
      status = await invokeWithDeadline('session_autonomy_request', { request: { action: 'control', operationId: 'desktop-reply-' + crypto.randomUUID(), goalId: view.goal.id, expectedRevision: view.goal.control_revision, control: { action: 'set_mode', mode: 'auto_reply' } } },
        30000, '切换结果尚未确认，请核对后重试。未启用自动回复，草稿已保留。');
      view = [...(status.goals || [])].reverse().find(v => v.sessionId === id);
    }
    const revision = view?.goal.control_revision, deadline = Date.now() + 30000;
    while (true) {
      assertCurrent();
      if (view?.goal.id !== goalId || view.goal.mode !== 'auto_reply' || view.goal.control_revision !== revision) {
        throw Error('执行方式已变化，请重新核对后启用');
      }
      if (view.unresolvedDeliveries?.length || view.goal.phase === 'needs_input') throw Error('原执行需要核对，请先处理「按目标执行」中的提示');
      if (view.legacyAutoReplyReady) break;
      if (Date.now() >= deadline) throw Error('原执行仍在收束，尚未启用回复。稍后点击按钮重试。');
      transitions.set(id, '正在切换：等待原执行停止'); context.chatAutomation.refreshState();
      await new Promise(resolve => setTimeout(resolve, 500));
      assertCurrent();
      status = await invokeWithDeadline('session_autonomy_request', { request: { action: 'status', sessionId: id } });
      view = [...(status.goals || [])].reverse().find(v => v.sessionId === id);
    }
    goals = (status.goals || []).filter(g => g.sessionId === current.sessionId);
  }
  async function applyReply(config) {
    const id = current.sessionId, context = owner;
    if (!id || !context || context.stopped) return;
    const stillCurrent = () => owner === context && !context.stopped && !context.frozen &&
      id === current.sessionId && id === snapshot().activeSessionId;
    const assertCurrent = () => {
      if (!stillCurrent()) throw Error('会话已切换，自动回复草稿已保留。');
    };
    const error = context.root.querySelector('#busy-mode-error'); error.textContent = '';
    try {
      assertCurrent();
      await prepareReply(id, context, assertCurrent);
      assertCurrent();
      const body = { sessionId: id, enabled: true, note: config.note, delaySeconds: config.delaySeconds, maxCount: config.maxCount };
      if (!config.preserveDuration) { body.minutes = config.minutes; if (!config.minutes) body.untilManual = true; }
      // The confirmed write updates the reply snapshot and emits its own
      // background refresh. A separate context read is not part of this receipt.
      return await window.lingerBusyAuto.apply(body);
    } catch (e) { if (stillCurrent()) showError(e); return { ok: false }; }
    finally { transitions.delete(id); if (owner === context && !context.stopped) context.chatAutomation.refreshState(); }
  }
  function primaryInk(background) {
    const rgb=background.match(/[\d.]+/g)?.slice(0,3).map(Number);if(!rgb||rgb.length!==3)return '#fff';
    const linear=rgb.map(v=>{v/=255;return v<=.04045?v/12.92:((v+.055)/1.055)**2.4;});
    const luminance=linear[0]*.2126+linear[1]*.7152+linear[2]*.0722;
    return 1.05/(luminance+.05)>=4.5?'#fff':'#000';
  }
  function createReply(root) {
    const sheet = document.createElement('section'); sheet.id = 'busy-sheet'; sheet.hidden = true;
    sheet.innerHTML = '<div class="busy-body">' +
      '<p class="field-note"></p><div class="busy-durations">' + [0, 30, 60, 120].map((n, i) => '<button type="button" data-minutes="' + n + '">' + ['手动停止', '30 分钟', '1 小时', '2 小时'][i] + '</button>').join('') + '</div>' +
      '<p id="busy-status" class="busy-status"></p><p id="busy-mode-error" class="busy-mode-error" role="alert"></p>' +
      '<div class="busy-delay"><span>发送前等待</span><button type="button" data-step="-1" aria-label="少一秒">−</button><input id="busy-delay" type="number" min="0" max="60" inputmode="numeric" aria-label="等待秒数"><span>秒</span><button type="button" data-step="1" aria-label="多一秒">+</button></div><p class="busy-delay-note"></p>' +
      '<div class="busy-delay"><span>最多代回</span><button type="button" data-count="-1" aria-label="少一次">−</button><input id="busy-max" type="number" min="1" max="99" inputmode="numeric" aria-label="代回次数"><span>次</span><button type="button" data-count="1" aria-label="多一次">+</button><button id="busy-max-none" type="button" data-unlimited="1">不限</button></div><p class="busy-delay-note"></p>' +
      '<label class="busy-note-label">每次回复的内容<textarea id="busy-note" rows="3" maxlength="80" placeholder="写下需要代回的指令；留空时使用原默认回复。"></textarea></label><button id="busy-off" type="button" hidden>停用回复</button></div>';
    root.append(sheet);
  }
  async function refresh() {
    if (!owner || owner.stopped) return;
    const context = owner, id = snapshot().activeSessionId || '', version = ++refreshVersion;
    if (id !== current.sessionId) {
      // Do not accept clicks against an unbound or previous session.
      const entry = header.querySelector('.chat-auto-entry');
      if (entry) entry.disabled = true;
      window.lingerSessionAutonomy?.setContext({});
      context.chatAutomation?.close();
    }
    const stillCurrent = () => context === owner && !context.stopped && version === refreshVersion &&
      id === (snapshot().activeSessionId || '');
    const next = id ? await invokeWithDeadline('dev_team_conversation_context', { sessionId: id }) : {};
    if (!stillCurrent()) return;
    if (id && (id !== current.sessionId || Date.now() - policyAt > 3000) && !transitions.has(id)) {
      const status = await invokeWithDeadline('session_autonomy_request', {request:{action:'status',sessionId:id}});
      if (!stillCurrent()) return;
      goals = status.goals || []; policyAt = Date.now();
    }
    current = { ...next, title: header.querySelector('.linger-ui-main__session-title')?.textContent || '当前会话' };
    const entry = header.querySelector('.chat-auto-entry'); if (entry) entry.disabled = !id;
    context.chatAutomation?.refreshState(); context.chatAutomation?.renderReplySettings();
  }
  async function prepare(id) {
    const context = owner;
    const valid = () => context && context === owner && !context.stopped &&
      id === current.sessionId && id === snapshot().activeSessionId;
    if (!id || !valid()) return false;
    try {
      await refresh();
      if (!valid()) return false;
      const status = await invokeWithDeadline('session_autonomy_request', { request: { action: 'status', sessionId: id } });
      if (!valid()) return false;
      goals = status.goals || [];
      return true;
    } catch (error) {
      if (!valid()) return false;
      throw error;
    }
  }
  function mount() {
    for (const item of document.querySelectorAll('.linger-ui-sidebar__item[data-session-id]')) {
      const button = item.querySelector('.linger-ui-sidebar__item-info');
      if (!button) continue;
      const text = todos[item.dataset.sessionId] || '';
      const badge = button.querySelector('.lsa-todo');
      if (!text) { badge?.remove(); continue; }
      if (badge) { if (badge.textContent !== text) badge.textContent = text; continue; }
      const next = document.createElement('span');
      next.className = 'lsa-todo';
      next.textContent = text;
      button.append(next);
    }
    const next = document.querySelector('.linger-ui-main__header');
    if (next === header && owner && !owner.stopped) return;
    if (owner) { owner.stopped = true; owner.life.abort(); }
    header = next; owner = null; current = {}; goals = []; if (!next) return;
    const root = next.closest('.linger-ui-root') || document.body, chatRoot = next.closest('.linger-ui-main') || next.parentElement;
    root.querySelector('#busy-sheet')?.remove(); createReply(root);
    const context = { desktop: true, root, chatRoot, automationHeader: header, scope: 'desktop', life: new AbortController(), localStorage, stopped: false, automationTransitions: transitions,
      getAutomationContext: () => current, prepareAutomation: prepare, showAutomationError: showError,
      primaryInk, automationMode: mode, readAutomationReply: readReply, applyAutomationReply: applyReply };
    owner = context; window.lingerInitChatActions(context);
    const entry = header.querySelector('.chat-auto-entry');
    if (entry) entry.disabled = true;
    const off = root.querySelector('#busy-off');
    off.addEventListener('click', () => {
      void context.chatAutomation.stopReply(async id => {
        try { return await window.lingerBusyAuto.apply({ sessionId: id, enabled: false }); }
        catch (error) { if (owner === context && id === current.sessionId) showError(error); }
      });
    }, { signal: context.life.signal });
    refresh().catch(showError);
  }
  window.lingerDesktopAutomation = {
    context: () => owner && !owner.stopped ? current : null,
    openReply: () => owner?.chatAutomation?.openReply(),
    refresh,
  };
  new MutationObserver(mount).observe(document.documentElement, { childList: true, subtree: true });
  window.addEventListener('linger-session-autonomy-state', e => {
    goals = e.detail.goals || [];
    todos = e.detail.todos || {};
    mount(); owner?.chatAutomation?.refreshState();
  });
  window.addEventListener('linger-busy-auto-state', () => {
    const context = owner, id = snapshot().activeSessionId || '';
    if (!context || context.stopped || (backgroundRefresh?.context === context && backgroundRefresh.id === id)) return;
    const attempt = backgroundRefresh = {context, id};
    // Coalesce reads for the same view, not across conversations. A timeout or
    // completion from the old view cannot clear the new view's pending read.
    refresh().catch(() => {}).finally(() => {
      if (backgroundRefresh === attempt) backgroundRefresh = null;
    });
  });
  mount();
})();
