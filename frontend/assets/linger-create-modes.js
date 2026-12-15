/* Desktop creation menu. The existing conversation button remains its action owner. */
(() => {
  'use strict';
  if (!window.__TAURI_INTERNALS__ || window.lingerDesktopCreateModes) return;
  const selector = '.linger-ui-sidebar__new-session,.linger-ui-sidebar__empty-create';
  let menu = null, trigger = null, bypass = null, leaveTimer = null, hoverTimer = null, pinned = false;
  const targetTrigger = target => target instanceof Element ? target.closest(selector) : null;
  function close(restoreFocus = false) {
    clearTimeout(leaveTimer);
    clearTimeout(hoverTimer);
    const opener = trigger, oldMenu = menu;
    // Removing a focused item dispatches focusout synchronously. Clear ownership
    // before touching DOM so a reentrant dismissal cannot remove it twice.
    menu = null; trigger = null; pinned = false;
    opener?.setAttribute('aria-expanded', 'false');
    oldMenu?.remove();
    if (restoreFocus && opener?.isConnected) opener.focus({preventScroll:true});
  }
  function choose(kind) {
    const opener = trigger;
    if (!opener?.isConnected || opener.disabled) { close(); return; }
    close(true);
    if (kind === 'conversation') {
      bypass = opener;
      try { opener.click(); } finally { bypass = null; }
    } else if (kind === 'workflow') window.lingerWorkflows?.open();
  }
  function open(opener, focus = false, last = false) {
    clearTimeout(leaveTimer);
    if (!opener?.isConnected || opener.disabled) return;
    if (trigger !== opener || !menu) {
      close(); trigger = opener;
      opener.setAttribute('aria-haspopup', 'menu');
      opener.setAttribute('aria-controls', 'linger-desktop-create-menu');
      opener.setAttribute('aria-expanded', 'true');
      menu = document.createElement('div'); menu.id = 'linger-desktop-create-menu';
      menu.className = 'linger-create-menu'; menu.setAttribute('role', 'menu');
      menu.setAttribute('aria-label', '新建'); menu.setAttribute('data-tauri-no-drag-region', '');
      for (const [kind, label, hint, available] of [
        ['conversation', '普通会话', '选择项目和模型，直接开始交流', true],
        ['workflow', '工作流', '选择模板，按预设步骤执行', !!window.lingerWorkflows],
      ]) {
        const item = document.createElement('button'); item.type = 'button';
        item.setAttribute('role', 'menuitem'); item.tabIndex = -1; item.dataset.createMode = kind;
        item.disabled = !available;
        const title = document.createElement('strong'); title.textContent = label;
        const detail = document.createElement('span'); detail.textContent = available ? hint : '模块未载入，请刷新后重试';
        item.append(title, detail); item.addEventListener('click', () => choose(kind)); menu.append(item);
      }
      document.body.append(menu);
      const rect = opener.getBoundingClientRect(), bounds = menu.getBoundingClientRect();
      menu.style.left = Math.max(8, Math.min(rect.left, window.innerWidth - bounds.width - 8)) + 'px';
      menu.style.top = (rect.bottom + bounds.height + 8 <= window.innerHeight ? rect.bottom + 6 : Math.max(8, rect.top - bounds.height - 6)) + 'px';
    }
    if (focus) {
      const items = [...menu.querySelectorAll('button:not(:disabled)')];
      (last ? items.at(-1) : items[0])?.focus({preventScroll:true});
    }
  }
  document.addEventListener('click', event => {
    const opener = targetTrigger(event.target);
    if (!opener || bypass === opener || opener.disabled) return;
    event.preventDefault(); event.stopImmediatePropagation();
    if (menu && trigger === opener && pinned) close(true); else { open(opener, true); pinned = true; }
  }, true);
  document.addEventListener('pointerover', event => {
    if (menu?.contains(event.target)) { clearTimeout(leaveTimer); return; }
    const opener = targetTrigger(event.target);
    if (opener && !opener.contains(event.relatedTarget)) {
      clearTimeout(hoverTimer);
      hoverTimer = setTimeout(() => { if (opener.matches(':hover')) open(opener); }, 120);
    }
  });
  document.addEventListener('pointerout', event => {
    const opener = targetTrigger(event.target);
    if (opener && !opener.contains(event.relatedTarget)) clearTimeout(hoverTimer);
    if (!menu || !(trigger?.contains(event.target) || menu.contains(event.target))) return;
    if (trigger?.contains(event.relatedTarget) || menu.contains(event.relatedTarget)) return;
    clearTimeout(leaveTimer); leaveTimer = setTimeout(() => {
      if (!menu?.contains(document.activeElement)) close();
    }, 180);
  });
  document.addEventListener('pointerdown', event => {
    if (menu && !menu.contains(event.target) && !trigger?.contains(event.target)) close();
  }, true);
  document.addEventListener('keydown', event => {
    const opener = targetTrigger(event.target);
    if (opener && ['ArrowDown', 'ArrowUp'].includes(event.key)) {
      event.preventDefault(); event.stopPropagation(); open(opener, true, event.key === 'ArrowUp'); pinned = true; return;
    }
    if (!menu) return;
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(true); return; }
    if (!menu.contains(event.target)) return;
    const items = [...menu.querySelectorAll('button:not(:disabled)')], index = items.indexOf(document.activeElement);
    if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
      event.preventDefault();
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 : (index + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
      items[next]?.focus();
    } else if (event.key === 'Tab') close(true);
  }, true);
  document.addEventListener('focusout', event => {
    if (menu?.contains(event.target) && !menu.contains(event.relatedTarget) && event.relatedTarget !== trigger) close();
  });
  window.addEventListener('resize', () => close());
  window.addEventListener('blur', () => close());
  document.addEventListener('scroll', event => { if (menu && !menu.contains(event.target)) close(); }, true);
  window.lingerDesktopCreateModes = {close};
})();
