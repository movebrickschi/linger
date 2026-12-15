/* Native window operations only. No account, conversation or transport writes.
 * Manual dragging follows https://v2.tauri.app/learn/window-customization/. */
(function () {
  function initialize() {
  if (document.documentElement.dataset.lingerTitlebar !== 'windows'
      || window.lingerWindowsChrome) return;
  const ipc = window.__TAURI_INTERNALS__;
  const label = ipc?.metadata?.currentWindow?.label;
  if (label !== 'linger-authorized-main') return;
  const invoke = action => ipc.invoke('plugin:window|' + action, {label});
  const controls = document.createElement('div');
  controls.className = 'linger-windows-controls';
  controls.setAttribute('role', 'group');
  controls.setAttribute('aria-label', '窗口控制');
  controls.setAttribute('data-tauri-no-drag-region', '');
  // These are window glyphs drawn at their final 12px size, not font characters.
  controls.innerHTML = `
    <button type="button" data-window-action="minimize" aria-label="最小化" title="最小化">
      <svg viewBox="0 0 12 12" aria-hidden="true"><path d="M1 6.5h10"/></svg>
    </button>
    <button type="button" data-window-action="toggle_maximize" aria-label="最大化" title="最大化">
      <svg class="linger-window-maximize" viewBox="0 0 12 12" aria-hidden="true"><rect x="1.5" y="1.5" width="9" height="9"/></svg>
      <svg class="linger-window-restore" viewBox="0 0 12 12" aria-hidden="true"><path d="M3.5 3.5v-2h7v7h-2"/><rect x="1.5" y="3.5" width="7" height="7"/></svg>
    </button>
    <button type="button" data-window-action="close" aria-label="关闭" title="关闭">
      <svg viewBox="0 0 12 12" aria-hidden="true"><path d="m1.5 1.5 9 9m0-9-9 9"/></svg>
    </button>`;
  const fallback = document.createElement('header');
  fallback.className = 'linger-windows-fallback';
  fallback.setAttribute('aria-label', 'Linger 标题栏');
  fallback.innerHTML = '<img src="/assets/linger-icon.png" alt=""><span>linger</span>';
  const notice = document.createElement('p');
  notice.className = 'linger-windows-chrome-error';
  notice.setAttribute('role', 'alert');
  notice.hidden = true;
  document.body.append(fallback, controls, notice);

  let busy = false, stateVersion = 0, frame = 0, noticeTimer, lastPress, lastToggle = -Infinity;
  const maximizeButton = controls.querySelector('[data-window-action="toggle_maximize"]');
  function report(error) {
    console.error('[window-chrome]', error);
    notice.textContent = '窗口操作失败，请重试。';
    notice.hidden = false;
    clearTimeout(noticeTimer);
    noticeTimer = setTimeout(() => { notice.hidden = true; }, 4000);
  }
  async function syncMaximized() {
    const version = ++stateVersion;
    try {
      const maximized = await invoke('is_maximized');
      if (version !== stateVersion) return;
      controls.dataset.maximized = String(!!maximized);
      const name = maximized ? '还原' : '最大化';
      maximizeButton.setAttribute('aria-label', name);
      maximizeButton.setAttribute('title', name);
    } catch (error) { console.warn('[window-chrome] state', error); }
  }
  async function act(action) {
    if (busy) return;
    busy = true;
    try {
      await invoke(action);
      if (action === 'toggle_maximize') await syncMaximized();
    } catch (error) { report(error); }
    finally { busy = false; }
  }
  function update() {
    frame = 0;
    fallback.hidden = !!document.querySelector('.linger-ui-titlebar');
  }
  function schedule() {
    if (!frame) frame = requestAnimationFrame(update);
  }
  controls.addEventListener('mousedown', event => event.stopPropagation());
  controls.addEventListener('dblclick', event => event.stopPropagation());
  controls.addEventListener('click', event => {
    const button = event.target.closest('button[data-window-action]');
    if (!button) return;
    event.stopPropagation();
    void act(button.dataset.windowAction);
  });
  // Capture blank/header-logo presses before the bundled titlebar's handlers or
  // Tauri's data-tauri-drag-region handler can issue a second native operation.
  const interactive = 'button,a,input,textarea,select,[role="button"],[role="combobox"],'
    + '[contenteditable="true"],[data-tauri-no-drag-region],.base-select,'
    + '.linger-client-engine,.linger-env-status,.linger-app-mode';
  document.addEventListener('mousedown', event => {
    if (event.button !== 0 || !(event.target instanceof Element)) return;
    if (!event.target.closest('.linger-ui-titlebar,.linger-windows-fallback')
        || event.target.closest(interactive)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    // Windows' native move loop may consume mouseup, resetting WebView2's
    // click count. Keep screen-coordinate timing as a fallback for that case.
    const doublePress = event.detail === 2 || (lastPress
      && event.timeStamp - lastPress.time < 500
      && Math.abs(event.screenX - lastPress.x) <= 4
      && Math.abs(event.screenY - lastPress.y) <= 4);
    lastPress = doublePress ? null : {time:event.timeStamp,x:event.screenX,y:event.screenY};
    if (doublePress) {
      lastToggle = event.timeStamp;
      void act('toggle_maximize');
    }
    else invoke('start_dragging').catch(report);
  }, true);
  document.addEventListener('dblclick', event => {
    if (event.button !== 0 || !(event.target instanceof Element)
        || !event.target.closest('.linger-ui-titlebar,.linger-windows-fallback')
        || event.target.closest(interactive)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    // WebView2 can deliver dblclick after a native drag loop without delivering
    // the second mousedown. Do not toggle twice when both events arrive.
    if (event.timeStamp - lastToggle >= 500) {
      lastToggle = event.timeStamp;
      lastPress = null;
      void act('toggle_maximize');
    }
  }, true);
  const observer = new MutationObserver(schedule);
  const app = document.getElementById('app');
  if (app) observer.observe(app, {childList: true, subtree: true});
  window.addEventListener('resize', syncMaximized);
  window.addEventListener('focus', syncMaximized);
  window.lingerWindowsChrome = {version: 1};
  update();
  void syncMaximized();
  }
  // Native initialization marks the platform at DOMContentLoaded, before this
  // listener. Defer scripts themselves run before that event.
  if (document.readyState !== 'complete') {
    document.addEventListener('DOMContentLoaded', initialize, {once: true});
  } else initialize();
})();
