// 打开软件时：没有中继账号就弹出登录框。注册、找回密码都在这个框里。
// 设置 → 手机同步只显示登录状态，不放注册表单。
// 密码只交给 mobile_account_* 命令，不进 update_settings。
// 前端只保存无凭据元数据；Settings 兼容投影由后端仓库维护。
(function () {
  var accountEmail = '';
  var accountSession = '';
  var paneName = 'login';
  var openGen = 0;
  var root = null;
  var booted = false;
  var accounts = null;
  var repairId = null;
  var accountList = null;
  var returnFocus = null;
  var listBusy = false;

  function currentUnreadCount(source) {
    try {
      if (source === undefined) source = window.lingerAccountUnread?.snapshot();
      var active = accounts?.accounts.find(function (row) { return row.id === accounts.activeAccountId; });
      if (!active || source?.email !== active.email) return null;
      return Number.isSafeInteger(source.count) && source.count >= 0 ? source.count : null;
    } catch (error) { return null; }
  }
  function savedUnreadCount(id) {
    try {
      var value = JSON.parse(localStorage.getItem('linger.account.unread.' + id));
      return Number.isSafeInteger(value?.count) && value.count >= 0 ? value.count : null;
    } catch (error) { return null; }
  }
  function rememberUnreadCount(source) {
    var id = accounts && accounts.activeAccountId, count = currentUnreadCount(source);
    if (!id || count === null || savedUnreadCount(id) === count) return;
    try { localStorage.setItem('linger.account.unread.' + id, JSON.stringify({ count: count })); } catch (error) { /* Keep the live count when storage is unavailable. */ }
  }
  window.addEventListener('linger:unread-change', function (event) {
    rememberUnreadCount(event.detail);
    if (accountList?.open) renderAccountList();
  });

  var COPY = {
    login: '手机和电脑用同一个邮箱。还没有账号，可以在这里注册。',
    reg: '验证码会发到这个邮箱。注册完成后，手机用同一个邮箱登录。',
    forgot: '验证码会发到这个邮箱，通过后设置一个新密码。'
  };
  var TITLES = { login: '登录 Linger', reg: '注册 Linger', forgot: '找回密码' };

  function messageOf(error, fallback) {
    if (!error) return fallback;
    if (typeof error === 'string') return error;
    return error.message || fallback;
  }

  function invoke(cmd, args) {
    var internals = window.__TAURI_INTERNALS__;
    if (!internals || typeof internals.invoke !== 'function') {
      return Promise.reject(new Error('桌面命令还没准备好'));
    }
    return internals.invoke(cmd, args || {});
  }

  function installSessionProps() {
    if (typeof window.__lingerAccountEmail === 'string') accountEmail = window.__lingerAccountEmail;
    if (typeof window.__lingerAccountSession === 'string') accountSession = window.__lingerAccountSession;
    Object.defineProperty(window, '__lingerAccountEmail', {
      configurable: true,
      get: function () { return accountEmail; },
      set: function (value) {
        if (accounts) return;
        accountEmail = value || '';
        refreshStatus();
      }
    });
    Object.defineProperty(window, '__lingerAccountSession', {
      configurable: true,
      get: function () { return accountSession; },
      set: function (value) {
        if (accounts) return;
        accountSession = value || '';
        refreshStatus();
      }
    });
  }

  function el(html) {
    var wrap = document.createElement('div');
    wrap.innerHTML = html;
    return wrap.firstElementChild;
  }

  function field(label, name, type, autocomplete) {
    return '<label>' + label +
      '<input name="' + name + '" type="' + type + '" autocomplete="' + autocomplete + '" required>' +
      '</label>';
  }

  function captchaBlock() {
    return '<label>图形验证码</label>' +
      '<div class="linger-auth__row"><img data-cap alt="图形验证码">' +
      '<button type="button" class="linger-auth__ghost" data-refresh aria-label="换一张">换一张</button></div>' +
      '<input name="captcha" autocomplete="off" required>' +
      '<button type="button" class="linger-auth__ghost" data-send>发送验证码</button>';
  }

  function buildDialog() {
    if (document.getElementById('linger-auth')) return;
    root = el(
      '<div id="linger-auth" class="linger-auth" hidden>' +
        '<div class="linger-auth__veil" data-close></div>' +
        '<div class="linger-auth__card" role="dialog" aria-modal="true" aria-labelledby="linger-auth-title">' +
          '<button type="button" class="linger-auth__x" data-close aria-label="关闭">×</button>' +
          '<div class="linger-auth__scroll">' +
            '<img class="linger-auth__mark" alt="" src="/assets/linger-icon.png">' +
            '<h2 class="linger-auth__title" id="linger-auth-title">登录 Linger</h2>' +
            '<p class="linger-auth__sub" data-sub></p>' +
            '<div class="linger-auth__tabs" role="tablist">' +
              '<span class="linger-auth__pill" data-pill></span>' +
              '<button type="button" data-show="login" role="tab">登录</button>' +
              '<button type="button" data-show="reg" role="tab">注册</button>' +
              '<button type="button" data-show="forgot" role="tab">找回</button>' +
            '</div>' +
            '<div class="linger-auth__stage" data-stage>' +
              '<form data-pane="login">' +
                field('邮箱', 'email', 'email', 'username') +
                field('密码', 'password', 'password', 'current-password') +
                '<button type="submit" class="linger-auth__primary">登录</button>' +
              '</form>' +
              '<form data-pane="reg">' +
                field('邮箱', 'email', 'email', 'username') +
                field('密码', 'password', 'password', 'new-password') +
                captchaBlock() +
                field('邮箱验证码', 'code', 'text', 'one-time-code') +
                '<button type="submit" class="linger-auth__primary">注册</button>' +
              '</form>' +
              '<form data-pane="forgot">' +
                field('邮箱', 'email', 'email', 'username') +
                captchaBlock() +
                field('邮箱验证码', 'code', 'text', 'one-time-code') +
                field('新密码', 'password', 'password', 'new-password') +
                '<button type="submit" class="linger-auth__primary">重置密码</button>' +
              '</form>' +
            '</div>' +
            '<p class="linger-auth__err" data-err role="alert"></p>' +
            '<button type="button" class="linger-auth__ghost" data-relay>中继设置</button>' +
          '</div>' +
          '<div class="linger-auth__done" data-done>' +
            '<span class="linger-auth__check" aria-hidden="true"></span>' +
            '<p data-done-text>已登录</p>' +
          '</div>' +
        '</div>' +
      '</div>'
    );
    document.body.appendChild(root);
    root.querySelector('[data-relay]').onclick = openRelaySettings;
    wireDialog(root);
  }

  function wireDialog(dialog) {
    var err = dialog.querySelector('[data-err]');
    var caps = { reg: {}, forgot: {} };
    var stage = dialog.querySelector('[data-stage]');

    function say(text) {
      err.textContent = text || '';
      err.classList.remove('is-shake');
      if (text) {
        void err.offsetWidth;
        err.classList.add('is-shake');
      }
    }

    function formOf(name) {
      return dialog.querySelector('form[data-pane="' + name + '"]');
    }

    function fitStage() {
      var form = formOf(paneName);
      if (!form) return;
      stage.style.height = form.scrollHeight + 'px';
    }

    function movePill() {
      var btn = dialog.querySelector('[data-show="' + paneName + '"]');
      var pill = dialog.querySelector('[data-pill]');
      if (!btn || !pill) return;
      pill.style.width = btn.offsetWidth + 'px';
      pill.style.transform = 'translateX(' + btn.offsetLeft + 'px)';
    }

    function showPane(name) {
      if (!COPY[name]) name = 'login';
      paneName = name;
      dialog.querySelectorAll('form').forEach(function (form) {
        var on = form.getAttribute('data-pane') === name;
        form.classList.toggle('is-on', on);
        try { form.inert = !on; } catch (error) { /* 旧内核没有 inert */ }
      });
      dialog.querySelectorAll('[data-show]').forEach(function (btn) {
        var on = btn.getAttribute('data-show') === name;
        btn.classList.toggle('is-on', on);
        btn.setAttribute('aria-selected', on ? 'true' : 'false');
      });
      dialog.querySelector('#linger-auth-title').textContent = TITLES[name];
      dialog.querySelector('[data-sub]').textContent = COPY[name];
      say('');
      fitStage();
      movePill();
      var emailInput = formOf(name).querySelector('input[name="email"]');
      if (emailInput && !emailInput.value && accountEmail) emailInput.value = accountEmail;
      var focus = formOf(name).querySelector('input');
      if (focus && dialog.classList.contains('is-in')) focus.focus();
    }

    function loadCap(name) {
      invoke('mobile_account_captcha').then(function (payload) {
        caps[name] = payload || {};
        var img = formOf(name).querySelector('[data-cap]');
        if (!img || !payload || !payload.svg) return;
        img.classList.remove('is-ready');
        img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(payload.svg);
        img.onload = function () { img.classList.add('is-ready'); };
      }).catch(function (error) {
        say(messageOf(error, '图形验证码没有取到'));
      });
    }

    function cool(btn) {
      var left = 60;
      var base = '发送验证码';
      btn.disabled = true;
      var timer = setInterval(function () {
        left -= 1;
        btn.textContent = left > 0 ? (base + '（' + left + '）') : base;
        if (left <= 0) {
          clearInterval(timer);
          btn.disabled = false;
        }
      }, 1000);
    }

    function succeed(text) {
      var done = dialog.querySelector('[data-done]');
      dialog.querySelector('[data-done-text]').textContent = text;
      done.classList.add('is-on');
      var gen = openGen;
      setTimeout(function () {
        if (gen !== openGen) return;
        closeDialog();
      }, 720);
    }

    function busy(button, label, work) {
      if (button.disabled) return;
      var previous = button.textContent;
      button.disabled = true;
      button.textContent = label;
      window.lingerInteractions?.busy(button, true);
      var gen = openGen;
      work().then(function (result) {
        if (gen !== openGen) return;
        button.disabled = false;
        button.textContent = previous;
        window.lingerInteractions?.busy(button, false);
        return result;
      }, function (error) {
        if (gen !== openGen) return;
        button.disabled = false;
        button.textContent = previous;
        window.lingerInteractions?.busy(button, false);
        say(messageOf(error, '没有完成'));
      });
    }

    dialog.querySelectorAll('[data-show]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var name = btn.getAttribute('data-show');
        var from = formOf(paneName).querySelector('input[name="email"]');
        var to = formOf(name).querySelector('input[name="email"]');
        if (from && to && from.value && !to.value) to.value = from.value;
        showPane(name);
        if (name === 'reg' || name === 'forgot') loadCap(name);
      });
    });

    dialog.addEventListener('click', function (event) {
      if (event.target.closest('[data-close]')) closeDialog();
    });

    dialog.addEventListener('keydown', function (event) {
      if (event.key === 'Escape') {
        event.preventDefault();
        closeDialog();
        return;
      }
      if (event.key !== 'Tab') return;
      var nodes = Array.prototype.filter.call(
        dialog.querySelectorAll('button, input'),
        function (node) {
          var form = node.closest('form');
          if (form && !form.classList.contains('is-on')) return false;
          return !node.disabled && node.offsetParent;
        }
      );
      if (!nodes.length) return;
      var first = nodes[0];
      var last = nodes[nodes.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    });

    dialog.querySelectorAll('[data-refresh]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        btn.classList.toggle('is-flip');
        loadCap(btn.closest('form').getAttribute('data-pane'));
      });
    });

    dialog.querySelectorAll('[data-send]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var form = btn.closest('form');
        var name = form.getAttribute('data-pane');
        var data = Object.fromEntries(new FormData(form).entries());
        say('');
        btn.disabled = true;
        window.lingerInteractions?.busy(btn, true);
        invoke('mobile_account_send_code', {
          email: data.email || '',
          captchaId: (caps[name] && caps[name].id) || '',
          captcha: data.captcha || '',
          purpose: name === 'forgot' ? 'reset' : 'register'
        }).then(function () {
          window.lingerInteractions?.busy(btn, false);
          cool(btn);
          loadCap(name);
        }).catch(function (error) {
          window.lingerInteractions?.busy(btn, false);
          btn.disabled = false;
          say(messageOf(error, '没有发出'));
          loadCap(name);
        });
      });
    });

    formOf('reg').addEventListener('submit', function (event) {
      event.preventDefault();
      var data = Object.fromEntries(new FormData(event.target).entries());
      say('');
      busy(event.submitter || event.target.querySelector('[type="submit"]'), '注册中…', function () {
        return invoke('mobile_account_register', {
          email: data.email || '',
          password: data.password || '',
          emailCode: data.code || ''
        }).then(function (payload) {
          applyAccounts(payload);
          succeed('已注册并登录');
        });
      });
    });

    formOf('login').addEventListener('submit', function (event) {
      event.preventDefault();
      var data = Object.fromEntries(new FormData(event.target).entries());
      say('');
      busy(event.submitter || event.target.querySelector('[type="submit"]'), '登录中…', function () {
        return invoke('mobile_account_login', {
          email: data.email || '',
          password: data.password || '',
          accountId: repairId
        }).then(function (payload) {
          applyAccounts(payload);
          succeed('已登录');
        });
      });
    });

    formOf('forgot').addEventListener('submit', function (event) {
      event.preventDefault();
      var data = Object.fromEntries(new FormData(event.target).entries());
      say('');
      busy(event.submitter || event.target.querySelector('[type="submit"]'), '重置中…', function () {
        return invoke('mobile_account_reset', {
          email: data.email || '',
          emailCode: data.code || '',
          password: data.password || ''
        }).then(function () {
          repairId = null;
          loadAccounts();
          showPane('login');
          say('密码已重置，请登录');
        });
      });
    });

    window.addEventListener('resize', function () {
      if (dialog.hidden) return;
      fitStage();
      movePill();
    });

    dialog._showPane = showPane;
    dialog._loadCap = loadCap;
    showPane('login');
  }

  function openDialog(name) {
    buildDialog();
    var gen = ++openGen;
    root.querySelector('[data-done]').classList.remove('is-on');
    root.hidden = false;
    root._showPane(name || paneName || 'login');
    if (name === 'reg' || name === 'forgot') root._loadCap(name);
    window.requestAnimationFrame(function () {
      if (gen !== openGen) return;
      root.classList.add('is-in');
      var current = root.querySelector('form.is-on');
      if (current) root._showPane(current.getAttribute('data-pane'));
    });
  }

  function closeDialog() {
    if (!root || root.hidden) return;
    var gen = ++openGen;
    var wasVisible = root.classList.contains('is-in');
    root.classList.remove('is-in');
    if (!wasVisible || matchMedia('(prefers-reduced-motion: reduce)').matches || document.documentElement.dataset.perf === 'max') {
      root.hidden = true;
      return;
    }
    var card = root.querySelector('.linger-auth__card');
    var hide = function (event) {
      if (event && (event.target !== card || event.propertyName !== 'transform')) return;
      card.removeEventListener('transitionend', hide);
      if (gen !== openGen || root.classList.contains('is-in')) return;
      root.hidden = true;
    };
    card.addEventListener('transitionend', hide);
    setTimeout(function () { hide(); }, 420);
  }

  window.lingerOpenAccountDialog = function (name) { repairId = null; openDialog(name); };
  window.lingerOpenAccountList = openAccountList;

  function refreshStatus() {
    document.querySelectorAll('#linger-account-status').forEach(function (node) {
      var line = node.querySelector('[data-line]');
      var openBtn = node.querySelector('[data-open]');
      var logoutBtn = node.querySelector('[data-logout]');
      var loggedIn = accountSession !== '';
      var next = loggedIn
        ? ('已登录 ' + (accountEmail || '当前账号') + '。手机用同一个邮箱登录即可。')
        : '还没有登录。登录和注册在打开软件时的弹框里。';
      var keychainPending = accounts?.keychainAccessPending === true;
      if (keychainPending) next = '账号同步正在等待钥匙串授权。可在左下角账号菜单中选择“恢复账号状态”。';
      if (line && line.textContent !== next) line.textContent = next;
      if (openBtn) openBtn.hidden = loggedIn || keychainPending;
      if (logoutBtn && logoutBtn.hidden === loggedIn) logoutBtn.hidden = !loggedIn;
    });
  }

  function statusNode() {
    return el(
      '<div id="linger-account-status">' +
        '<p data-line>还没有登录。登录和注册在打开软件时的弹框里。</p>' +
        '<div class="row">' +
          '<button type="button" data-open>打开登录框</button>' +
          '<button type="button" class="ghost" data-switch>切换账号</button>' +
          '<button type="button" class="ghost" data-logout hidden>退出登录</button>' +
        '</div>' +
      '</div>'
    );
  }

  function wireStatus(node) {
    if (node.dataset.wired === '1') return;
    node.dataset.wired = '1';
    node.querySelector('[data-open]').addEventListener('click', function () {
      repairId = null; openDialog('login');
    });
    node.querySelector('[data-switch]').addEventListener('click', openAccountList);
    node.querySelector('[data-logout]').addEventListener('click', function () {
      var line = node.querySelector('[data-line]');
      invoke('mobile_account_logout').then(function (payload) {
        applyAccounts(payload);
        openAccountList();
      }).catch(function (error) {
        if (line) line.textContent = messageOf(error, '没有退出');
      });
    });
    refreshStatus();
    adoptSavedSession();
  }

  // 设置抽屉打开时，内存里的会话可能被登录前的空快照盖掉。磁盘上有会话就补回来。
  function adoptSavedSession() { loadAccounts().catch(function () {}); }

  function applyAccounts(payload) {
    if (!payload || !Array.isArray(payload.accounts)) return;
    if (accounts && payload.revision < accounts.revision) return;
    accounts = payload;
    rememberUnreadCount();
    var active = payload.accounts.find(function (row) { return row.id === payload.activeAccountId; });
    accountEmail = active ? active.email : '';
    accountSession = active && !payload.recoveryRequired ? 'signed-in' : '';
    refreshStatus();
    var entry = document.getElementById('linger-account-entry');
    if (entry) {
      var accountHint = active ? (active.label ? active.label + '\n' : '') + active.email : '尚未登录';
      if (payload.recoveryRequired) accountHint += '\n账号待恢复';
      entry.dataset.account = accountHint;
      entry.querySelector('[data-account-name]').textContent = payload.recoveryRequired ? '账号待恢复' : active?.label || 'Linger 账号';
      entry.querySelector('[data-account-email]').textContent = active?.email || '尚未登录';
      entry.setAttribute('aria-label', '切换 Linger 账号：' + accountHint.replace(/\n/g, ' · '));
    }
    renderAccountList();
    renderAccountManagement();
  }
  function loadAccounts() { return invoke('mobile_account_list').then(function (payload) { applyAccounts(payload); return payload; }); }
  var relayDialog = null, relayPending = null;
  function openRelaySettings() {
    if (!relayDialog) {
      relayDialog = document.createElement('dialog'); relayDialog.className = 'linger-relay-settings';
      relayDialog.setAttribute('aria-label', '中继设置');
      relayDialog.innerHTML = '<form><h2>中继设置</h2><p>切换中继会退出当前同步账号。各中继的已保存账号独立保留；切回后可重新选择账号。手机请打开相同的中继网址。</p><label>中继源地址<input name="origin" type="url" autocomplete="url" placeholder="https://relay.example.com" required></label><p data-relay-error role="alert"></p><div><button type="button" data-public>使用公共中继</button><button type="button" data-close>关闭</button><button type="submit">保存中继</button></div></form>';
      document.body.append(relayDialog);
      const policy=document.createElement('label');policy.innerHTML='<span><input type="checkbox" data-secure-required> 中继连接要求端到端加密</span>';
      const savePolicy=document.createElement('button');savePolicy.type='button';savePolicy.textContent='保存加密要求';
      policy.append(document.createTextNode('启用后请打开配对页重新扫码。'));
      savePolicy.onclick=async function(){savePolicy.disabled=true;const reset=window.lingerInteractions?.feedback(savePolicy,'pending');try{await invoke('mobile_sync_security',{required:policy.querySelector('input').checked});reset?.();relayDialog.querySelector('[data-relay-error]').textContent='';window.lingerInteractions?.feedback(savePolicy,'success',{message:'加密要求已保存'});}catch(error){reset?.();relayDialog.querySelector('[data-relay-error]').textContent=messageOf(error,'加密设置未完成');}finally{savePolicy.disabled=false;}};
      const pairing=document.createElement('button');pairing.type='button';pairing.textContent='打开手机配对页';pairing.onclick=function(){invoke('mobile_sync_open_pair').catch(function(error){relayDialog.querySelector('[data-relay-error]').textContent=messageOf(error,'配对页未打开');});};
      const policyRow=document.createElement('div');policyRow.append(savePolicy,pairing);relayDialog.querySelector('form').append(policy,policyRow);
      relayDialog.querySelector('[data-close]').onclick = function () { if (!listBusy) relayDialog.close(); };
      relayDialog.querySelector('[data-public]').onclick = function () { relayDialog.querySelector('input').value = 'https://linger.thinkerly.cn'; relayPending = null; };
      relayDialog.querySelector('input').oninput = function () { relayPending = null; };
      relayDialog.addEventListener('cancel', function (event) { if (listBusy) event.preventDefault(); });
      relayDialog.querySelector('form').onsubmit = async function (event) {
        event.preventDefault(); if (listBusy || !accounts) return;
        var origin = relayDialog.querySelector('input').value.trim();
        if (!relayPending || relayPending.origin !== origin) relayPending = { origin: origin, expectedRevision: accounts.revision, operationId: 'relay-' + crypto.randomUUID() };
        listBusy = true;
        relayDialog.querySelectorAll('button,input').forEach(function (node) { node.disabled = true; });
        try {
          applyAccounts(await invoke('mobile_relay_select', relayPending)); relayPending = null;
          relayDialog.querySelector('[data-relay-error]').textContent = '';
          window.lingerInteractions?.feedback(relayDialog.querySelector('button[type="submit"]'), 'success', {message:'中继设置已保存'});
        } catch (error) {
          relayDialog.querySelector('[data-relay-error]').textContent = messageOf(error, '中继设置未完成');
          await loadAccounts().catch(function () {});
          if (String(error).includes('revision_conflict')) relayPending = null;
        } finally {
          listBusy = false; relayDialog.querySelectorAll('button,input').forEach(function (node) { node.disabled = false; });
          renderAccountManagement(); renderAccountList();
        }
      };
    }
    loadAccounts().then(function () {
      if (!relayPending) relayDialog.querySelector('input').value = accounts.relayOrigin || 'https://linger.thinkerly.cn';
      relayDialog.querySelector('[data-relay-error]').textContent = '';
      if (!relayDialog.open) relayDialog.showModal(); relayDialog.querySelector('input').focus();
      invoke('mobile_sync_status').then(function(status){relayDialog.querySelector('[data-secure-required]').checked=!!status.e2eeRequired;}).catch(function(){});
    }).catch(function () {});
  }
  function closeAccountList() {
    if (!accountList || listBusy) return;
    var entry = document.getElementById('linger-account-entry');
    entry?.setAttribute('data-hover-blocked', '');
    accountList.close();
    window.LingerAccountMenu?.close(accountList.querySelector('[data-profile-root]'));
    entry?.setAttribute('aria-expanded', 'false');
    if (returnFocus && returnFocus.isConnected) returnFocus.focus();
  }
  function openAccountList(event) {
    // WebKit does not necessarily focus a button when it is clicked. Keep the
    // actual opener so closing the dialog does not send focus back to the page.
    var trigger = event && event.currentTarget;
    returnFocus = trigger && trigger.isConnected && typeof trigger.focus === 'function'
      ? trigger : document.activeElement;
    if (!returnFocus || returnFocus === document.body || returnFocus === document.documentElement) {
      returnFocus = document.getElementById('linger-account-entry');
    }
    if (!accountList) {
      accountList = document.createElement('dialog'); accountList.className = 'linger-accounts';
      accountList.id = 'linger-account-menu';
      accountList.setAttribute('aria-label', '账号菜单');
      accountList.innerHTML = '<div class="linger-account-menu-root" data-profile-root></div><p data-error role="alert"></p>';
      accountList.addEventListener('click', function (event) { if (event.target === accountList) { var r = accountList.getBoundingClientRect(); if (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom) closeAccountList(); } });
      document.body.appendChild(accountList);
      accountList.addEventListener('cancel', function (event) { event.preventDefault(); closeAccountList(); });
      accountList.addEventListener('keydown', function (event) {
        if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
        var buttons = Array.from(accountList.querySelectorAll('button:not([disabled]):not([hidden])'));
        var index = buttons.indexOf(document.activeElement);
        if (buttons.length) { event.preventDefault(); buttons[(index + (event.key === 'ArrowDown' ? 1 : buttons.length - 1)) % buttons.length].focus(); }
      });
    }
    accountList.querySelector('[data-error]').textContent = '';
    if (!accountList.open) accountList.showModal();
    document.getElementById('linger-account-entry')?.setAttribute('aria-expanded', 'true');
    renderAccountList(); loadAccounts().catch(function (error) { accountList.querySelector('[data-error]').textContent = messageOf(error, '账号列表暂不可用'); });
  }
  function accountAction(command, args, button) {
    if (listBusy) return;
    listBusy = true;
    renderAccountList();
    accountList.querySelector('[data-error]').textContent = '';
    invoke(command, args).then(function (payload) {
      applyAccounts(payload);
      accountList.querySelector('[data-error]').textContent = payload.warning || '';
    }).catch(function (error) {
      accountList.querySelector('[data-error]').textContent = messageOf(error, '账号操作未完成');
      return loadAccounts();
    }).finally(function () { listBusy = false; renderAccountList(); });
  }
  function renderAccountList() {
    if (!accountList || !accounts) return;
    var host = accountList.querySelector('[data-profile-root]');
    if (!window.LingerAccountMenu) { accountList.querySelector('[data-error]').textContent = '账号菜单未加载，请重新打开应用'; return; }
    var active = accounts.accounts.find(function (row) { return row.id === accounts.activeAccountId; });
    var unreadCount = currentUnreadCount();
    rememberUnreadCount();
    var hadFocus = accountList.contains(document.activeElement);
    var focused = document.activeElement;
    window.LingerAccountMenu.render(host, {
      user: { name: active ? (active.label || 'Linger 账号') : '尚未登录', email: active ? active.email : '添加账号以同步手机与电脑', avatarUrl: '/avatars/linger-01.svg' },
      busy: listBusy, recoveryRequired: accounts.recoveryRequired,
      rows: accounts.accounts.slice().sort(function (a, b) { return Number(b.id === accounts.activeAccountId) - Number(a.id === accounts.activeAccountId) || b.lastUsedAt - a.lastUsedAt; }).map(function (row) {
        var isActive = row.id === accounts.activeAccountId;
        return { id: row.id, email: row.email, label: row.label,
          active: isActive, disabled: accounts.recoveryRequired,
          unreadCount: isActive && unreadCount !== null ? unreadCount : savedUnreadCount(row.id),
          unreadStale: !isActive || unreadCount === null,
          description: isActive ? '当前使用' : row.status === 'reauth_required' ? '需要重新登录' : '已保存登录态',
          markAllRead: isActive && unreadCount > 0 && !accounts.recoveryRequired ? function (button) {
            if (listBusy || accounts.recoveryRequired || accounts.activeAccountId !== row.id || !(currentUnreadCount() > 0)) return;
            button.closest('.linger-accounts__row')?.querySelector('[data-account-select]')?.focus();
            window.dispatchEvent(new CustomEvent('linger:mark-account-sessions-read', { detail: { email: row.email } }));
          } : undefined,
          select: function (button) {
            if (row.status === 'reauth_required') { closeAccountList(); repairId = row.id; openDialog('login'); root.querySelector('[data-pane="login"] input[name="email"]').value = row.email; }
            else if (!isActive) accountAction('mobile_account_switch', { accountId: row.id }, button);
          } };
      }),
      onAdd: function () { closeAccountList(); repairId = null; openDialog('login'); },
      onRecover: function () { accountAction('mobile_account_recover', {}); },
      onSettings: function () { closeAccountList(); window.dispatchEvent(new CustomEvent('linger:open-settings')); },
      onClose: closeAccountList,
      onLogout: function () { if (active) accountAction('mobile_account_logout', { accountId: active.id }); }
    });
    // Re-renders may replace a focused row; keep keyboard navigation inside the
    // native dialog, including WebKit which does not focus a clicked opener.
    if (accountList.open && (!hadFocus || !focused.isConnected)) {
      var first = accountList.querySelector('button:not([disabled]):not([hidden])');
      if (first) first.focus();
    }
  }

  var managerHost = null, managerBusy = false, managerLoading = false;
  var managerConfirmId = null, managerError = '', managerMessage = '', managerLoad = null;
  window.lingerMountAccountManagement = function (node) {
    managerHost = node;
    if (!node) return;
    managerConfirmId = null; managerError = ''; managerMessage = '';
    refreshAccountManagement();
  };
  window.lingerRefreshAccountManagement = refreshAccountManagement;
  function refreshAccountManagement() {
    if (!managerHost || !managerHost.isConnected) return Promise.resolve();
    if (managerLoad) return managerLoad;
    managerLoading = true; managerError = ''; renderAccountManagement();
    managerLoad = loadAccounts().catch(function (error) {
      managerError = messageOf(error, '账号列表暂不可用');
    }).finally(function () {
      managerLoading = false; managerLoad = null; renderAccountManagement();
    });
    return managerLoad;
  }
  function deleteManagedAccount(id) {
    if (managerBusy || listBusy || managerLoading || accounts?.recoveryRequired) return;
    // Delete only the explicitly confirmed local account ID. A changed current
    // account never changes the target of this operation.
    if (managerConfirmId !== id || !accounts?.accounts.some(function (row) { return row.id === id; })) return;
    managerBusy = true; listBusy = true; managerError = ''; managerMessage = '';
    renderAccountManagement(); renderAccountList();
    invoke('mobile_account_remove', { accountId: id }).then(function (payload) {
      applyAccounts(payload);
      managerMessage = payload.warning || '';
    }).catch(function (error) {
      managerError = messageOf(error, '账号删除未完成');
      // Reconcile an ambiguous result read-only; never resend a deletion.
      return loadAccounts().catch(function () {});
    }).finally(function () {
      managerConfirmId = null; managerBusy = false; listBusy = false;
      renderAccountManagement(); renderAccountList();
      if(managerError||managerMessage)window.lingerInteractions?.notify(managerError||managerMessage,managerError?'error':'warning',{surface:managerHost});
      else window.lingerInteractions?.notify('已从本机删除该账号','success',{surface:managerHost,confirmed:true});
    });
  }
  function renderAccountManagement() {
    if (!managerHost || !managerHost.isConnected) return;
    var host = managerHost;
    host.replaceChildren();
    var title = document.createElement('h2'); title.textContent = '账号管理';
    var intro = document.createElement('p'); intro.className = 'account-management-hint';
    intro.textContent = '管理保存在此电脑上的 Linger 账号。删除会清除本机登录状态并尝试退出此设备，不会注销账号，也不会删除本机会话与项目。';
    host.append(title, intro);
    var relayButton = document.createElement('button'); relayButton.type = 'button'; relayButton.textContent = '中继设置'; relayButton.onclick = openRelaySettings; relayButton.disabled = listBusy; host.append(relayButton);
    var status = document.createElement('p'); status.setAttribute('role', managerError ? 'alert' : 'status');
    status.className = managerError ? 'account-management-error' : 'account-management-status';
    status.textContent = managerError || (managerLoading ? '正在读取账号…' : managerMessage);
    host.append(status);
    var disabled = managerBusy || listBusy || managerLoading || !accounts || accounts.recoveryRequired;
    var list = document.createElement('div'); list.className = 'account-management-list';
    var rows = accounts ? accounts.accounts.slice() : [];
    rows.sort(function (a, b) { return Number(b.id === accounts.activeAccountId) - Number(a.id === accounts.activeAccountId) || b.lastUsedAt - a.lastUsedAt; });
    if (!rows.length && !managerLoading && !managerError) {
      var empty = document.createElement('p'); empty.className = 'account-management-empty'; empty.textContent = '此电脑没有保存的账号'; list.append(empty);
    }
    rows.forEach(function (row) {
      var current = row.id === accounts.activeAccountId;
      var card = document.createElement('section'); card.className = 'account-management-row'; card.dataset.accountId = row.id;
      var info = document.createElement('div'); info.className = 'account-management-identity';
      var email = document.createElement('strong'); email.textContent = row.email;
      var state = document.createElement('span'); state.textContent = current ? '当前使用' : row.status === 'reauth_required' ? '需要重新登录' : '已保存登录态';
      info.append(email, state); card.append(info);
      var remove = document.createElement('button'); remove.type = 'button'; remove.className = 'account-management-delete';
      remove.textContent = '删除'; remove.dataset.deleteAccount = row.id; remove.disabled = disabled;
      remove.setAttribute('aria-label', '删除账号 ' + row.email);
      remove.onclick = function () { managerConfirmId = row.id; managerError = ''; managerMessage = ''; renderAccountManagement(); host.querySelector('[data-confirm-delete]')?.focus(); };
      card.append(remove);
      if (managerConfirmId === row.id) {
        var confirm = document.createElement('div'); confirm.className = 'account-management-confirm';
        var question = document.createElement('p'); question.textContent = '确认从此电脑删除 ' + row.email + '？' + (current ? '删除当前账号后将退出登录，其他保存账号仍保留。' : '当前使用的账号不受影响。');
        var cancel = document.createElement('button'); cancel.type = 'button'; cancel.textContent = '取消'; cancel.disabled = managerBusy;
        cancel.onclick = function () { managerConfirmId = null; renderAccountManagement(); Array.from(host.querySelectorAll('[data-delete-account]')).find(function (node) { return node.dataset.deleteAccount === row.id; })?.focus(); };
        var yes = document.createElement('button'); yes.type = 'button'; yes.className = 'account-management-delete'; yes.dataset.confirmDelete = row.id;
        yes.textContent = managerBusy ? '正在删除…' : '确认删除'; yes.disabled = disabled;
        yes.onclick = function () { deleteManagedAccount(row.id); };
        confirm.append(question, cancel, yes); card.append(confirm);
      }
      list.append(card);
    });
    host.append(list);
    if (managerError && !managerBusy) {
      var retry = document.createElement('button'); retry.type = 'button'; retry.textContent = '重新读取账号'; retry.onclick = refreshAccountManagement; host.append(retry);
    }
    if (accounts?.recoveryRequired) {
      var recovery = document.createElement('p'); recovery.className = 'account-management-error'; recovery.textContent = '账号状态待恢复，请从左下角账号菜单恢复后再管理账号。'; host.append(recovery);
    }
  }

  function tame(block) {
    var secret = block.querySelector('input[placeholder*="中继密钥"], input[placeholder*="RELAY_SECRET"]');
    if (secret && !secret.hidden) secret.hidden = true;
    var relayUrl = block.querySelector('input[placeholder*="中继地址"]');
    if (relayUrl && !relayUrl.hidden) relayUrl.hidden = true;
    block.querySelectorAll('form[data-pane], #linger-account-mount').forEach(function (old) {
      old.remove();
    });
    if (!block.querySelector('#linger-account-status')) {
      var hint = block.querySelector('p');
      var mount = statusNode();
      if (hint && hint.parentNode) hint.parentNode.insertBefore(mount, hint.nextSibling);
      else block.appendChild(mount);
      wireStatus(mount);
    } else {
      refreshStatus();
    }
  }

  var accountAnchor = null, accountPositionObserver = null, accountPositionFrame = 0;
  function positionAccountEntry() {
    if (accountPositionFrame) return;
    accountPositionFrame = requestAnimationFrame(function () {
      accountPositionFrame = 0;
      var entry = document.getElementById('linger-account-entry');
      if (!entry) return;
      var bottom = 14, sidebar = document.querySelector('.linger-ui-sidebar');
      var sidebarRect = sidebar && sidebar.getBoundingClientRect();
      var collapsed = sidebar && sidebar.classList.contains('collapsed');
      var wideSidebar = sidebarRect && !collapsed && sidebarRect.width > 100;
      var left = collapsed ? sidebarRect.left + Math.max(0, (sidebarRect.width - 40) / 2) : wideSidebar ? sidebarRect.left + 12 : 12;
      var expandedWidth = Math.min(190, wideSidebar ? sidebarRect.width - 24 : 190, innerWidth - left - 12);
      document.documentElement.style.setProperty('--linger-account-trigger-left', left + 'px');
      document.documentElement.style.setProperty('--linger-account-expand-width', Math.max(40, expandedWidth) + 'px');
      if (!collapsed && accountAnchor && accountAnchor.isConnected) {
        var area = accountAnchor.getBoundingClientRect();
        var right = left + expandedWidth, top = innerHeight - bottom - entry.offsetHeight;
        if (area.width > 0 && area.height > 0 && left < area.right && right > area.left && top < area.bottom && innerHeight - bottom > area.top) {
          bottom = Math.ceil(innerHeight - area.top + 10);
        }
      }
      var value = bottom + 'px';
      if (document.documentElement.style.getPropertyValue('--linger-account-trigger-bottom') !== value) {
        document.documentElement.style.setProperty('--linger-account-trigger-bottom', value);
      }
    });
  }
  function scan() {
    document.querySelectorAll('.linger-mobile-relay').forEach(tame);
    var anchor = document.querySelector('.linger-ui-composer__input-wrap');
    if (anchor !== accountAnchor) {
      accountAnchor = anchor;
      if (accountPositionObserver) accountPositionObserver.disconnect();
      if (typeof ResizeObserver === 'function') {
        accountPositionObserver = new ResizeObserver(positionAccountEntry);
        if (anchor) accountPositionObserver.observe(anchor);
        var sidebar = document.querySelector('.linger-ui-sidebar');
        if (sidebar) accountPositionObserver.observe(sidebar);
        var entry = document.getElementById('linger-account-entry');
        if (entry) accountPositionObserver.observe(entry);
      }
    }
    positionAccountEntry();
  }

  function boot() {
    if (booted) return;
    loadAccounts().then(function (payload) {
      booted = true;
      if (payload.keychainAccessPending) return;
      var active = payload.accounts.find(function (row) { return row.id === payload.activeAccountId; });
      if (active && !active.userId && !payload.recoveryRequired) invoke('mobile_account_refresh_identity').then(applyAccounts).catch(function () {});
      if (payload.recoveryRequired) openAccountList();
      else if (!payload.activeAccountId) openDialog('login');
    }).catch(function () { setTimeout(boot, 1000); });
  }

  installSessionProps();
  function start() {
    buildDialog();
    var entry = document.createElement('button');
    entry.type = 'button'; entry.id = 'linger-account-entry'; entry.className = 'linger-account-entry';
    entry.dataset.account = 'Linger 账号';
    entry.innerHTML = '<span class="linger-account-entry__details" aria-hidden="true"><span data-account-name>Linger 账号</span><span data-account-email>尚未登录</span></span>';
    entry.setAttribute('aria-label', '切换 Linger 账号'); entry.setAttribute('aria-haspopup', 'dialog');
    entry.setAttribute('aria-controls', 'linger-account-menu'); entry.setAttribute('aria-expanded', 'false');
    entry.onclick = openAccountList;
    entry.addEventListener('pointerleave', function () { entry.removeAttribute('data-hover-blocked'); });
    entry.addEventListener('pointermove', function (event) {
      if (event.movementX || event.movementY) entry.removeAttribute('data-hover-blocked');
    });
    document.body.append(entry);
    var internals = window.__TAURI_INTERNALS__;
    if (internals && internals.transformCallback) {
      var handler = internals.transformCallback(function (event) { applyAccounts(event.payload); });
      invoke('plugin:event|listen', { event: 'linger:accounts', target: { kind: 'Any' }, handler: handler }).catch(function () {});
    }
    window.addEventListener('focus', function () { loadAccounts().catch(function () {}); });
    window.addEventListener('resize', positionAccountEntry);
    scan();
    boot();
  }
  var observer = new MutationObserver(scan);
  observer.observe(document.documentElement, { childList: true, subtree: true });
  if (document.body) start();
  else document.addEventListener('DOMContentLoaded', start);
})();
