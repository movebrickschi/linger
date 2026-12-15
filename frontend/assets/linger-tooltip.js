/* ---------------------------------------------------------------------------
 * linger-tooltip.js — 全局 tooltip 委托（linger 追加，非 linger 原始产物）
 *
 * 为什么这么做：全应用有 ~132 处用原生 `title` 当提示，原生气泡延迟约 1 秒、样式与
 * 位置都不可控；应用里另有一套自己的 tooltip 组件，两套混用观感不一致。理想是全换成
 * 组件，但那 132 处散落在 BaseTooltip(284KB) / ChatRoomPanel(694KB) /
 * CursorAccountModal(486KB) 等**仍是原始混淆态**的 chunk 里——为「提示样式统一」这点
 * 收益去反混淆一大批文件，收益风险比最差。
 *
 * 所以改走**全局委托**：在 document 上接管带 title 的元素，把 title 转存后摘掉（抑制
 * 系统气泡的唯一办法），自己渲染一个受控浮层。**零侵入**——不改任何既有 chunk，132 处
 * 调用点一个都不用动；摘掉 index.html 里引本文件的那一行 <script> 即完整回滚（样式也
 * 随之消失，因为样式是本文件运行时注入的）。
 *
 * 几条稳妥处理：
 *   · 摘掉 title 的同时写一份 data-linger-tip + dataset.lingerTitle 副本，并在元素原本
 *     没有 aria-label 时补一个 aria-label，尽量不丢无障碍语义与「可能读 el.title 的代码」。
 *   · **排除 Monaco 编辑器子树**：它自带一套 hover 提示，两套会打架。
 *   · 只用 transform/opacity 做进出场，且非常驻——不踩 perf-override.css 的重绘红线。
 * ------------------------------------------------------------------------- */
(function () {
  if (window.__lingerTooltipInstalled) return;
  window.__lingerTooltipInstalled = true;

  // 样式随本文件注入，回滚（摘 <script>）时一起消失。
  var style = document.createElement('style');
  style.textContent =
    '.linger-tip{position:fixed;z-index:2147483600;max-width:320px;padding:6px 10px;' +
    'border-radius:10px;background:var(--linger-ui-surface-elevated,#313248);' +
    'color:var(--linger-ui-text,#e6e6f0);font-size:12px;line-height:1.5;' +
    'box-shadow:var(--linger-ui-shadow-md,0 8px 24px #0000004d);' +
    'border:1px solid var(--linger-ui-hairline,#ffffff0f);pointer-events:none;' +
    'white-space:pre-wrap;word-break:break-word;opacity:0;transform:translateY(2px);' +
    'transition:opacity .12s ease,transform .12s ease;}' +
    '.linger-tip--show{opacity:1;transform:none;}';
  document.head.appendChild(style);

  var tipEl = null;
  var curTarget = null;
  var showTimer = 0;
  var dismissedTarget = null;

  function ensureTip() {
    if (!tipEl) {
      tipEl = document.createElement('div');
      tipEl.className = 'linger-tip';
      tipEl.setAttribute('role', 'tooltip');
      (document.body || document.documentElement).appendChild(tipEl);
    }
    return tipEl;
  }

  function hide() {
    curTarget = null;
    if (showTimer) { clearTimeout(showTimer); showTimer = 0; }
    if (tipEl) tipEl.classList.remove('linger-tip--show');
  }

  function place(el, t) {
    var r = el.getBoundingClientRect();
    t.style.left = '0px';
    t.style.top = '0px';
    var tr = t.getBoundingClientRect();
    var x = r.left + r.width / 2 - tr.width / 2;
    var y = r.top - tr.height - 8;
    if (y < 4) y = r.bottom + 8; // 上方放不下就翻到下方
    x = Math.max(4, Math.min(x, window.innerWidth - tr.width - 4));
    t.style.left = x + 'px';
    t.style.top = y + 'px';
  }

  // 找到「带 title 或已转存过 tip」且不在 Monaco 内的最近祖先。
  function resolve(node) {
    if (!node || !node.closest) return null;
    var el = node.closest('[title], [data-linger-tip], [data-tip]');
    if (!el) return null;
    if (el.closest('.monaco-editor')) return null;
    return el;
  }

  // 把原生 title 转存并摘掉，返回提示文本。
  function textOf(el) {
    var dataTip = el.getAttribute('data-tip');
    if (dataTip) {
      return dataTip;
    }
    var title = el.getAttribute('title');
    if (title != null && title !== '') {
      el.setAttribute('data-linger-tip', title);
      el.dataset.lingerTitle = title;
      if (!el.getAttribute('aria-label')) {
        el.setAttribute('aria-label', title);
        el.setAttribute('data-linger-aria', '1');
      }
      el.removeAttribute('title');
      return title;
    }
    return el.getAttribute('data-linger-tip') || '';
  }

  function show(el) {
    if (dismissedTarget === el || !matchMedia('(hover: hover)').matches && !el.matches(':focus-visible')) return;
    var text = textOf(el);
    if (!text) return;
    curTarget = el;
    var t = ensureTip();
    t.textContent = text;
    place(el, t);
    requestAnimationFrame(function () {
      if (curTarget === el) { place(el, t); t.classList.add('linger-tip--show'); }
    });
  }

  document.addEventListener('mouseover', function (e) {
    var el = resolve(e.target);
    if (!el) { if (curTarget) hide(); return; }
    if (el === curTarget) return;
    show(el);
  }, true);

  document.addEventListener('mouseout', function (e) {
    if (dismissedTarget && !dismissedTarget.contains(e.relatedTarget)) dismissedTarget = null;
    // 只有真的离开当前目标（去到它之外）才收起，移到子元素上不算。
    if (curTarget && !curTarget.contains(e.relatedTarget)) hide();
  }, true);

  document.addEventListener('focusin', function (e) {
    var el = resolve(e.target);
    if (el && el.matches(':focus-visible')) show(el); else hide();
  }, true);

  document.addEventListener('focusout', function (e) {
    if (dismissedTarget && dismissedTarget.contains(e.target)) dismissedTarget = null;
    hide();
  }, true);
  document.addEventListener('scroll', hide, true);
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' || e.key === 'Enter' || e.key === ' ') { dismissedTarget = resolve(e.target); hide(); }
  }, true);
  document.addEventListener('pointerdown', function (e) {
    dismissedTarget = resolve(e.target);
    if (dismissedTarget) textOf(dismissedTarget);
    hide();
  }, true);
  document.addEventListener('click', hide, true);
  window.addEventListener('blur', hide);
})();
