// 快捷指令的账号同步。判断在 Rust。这里只画抽屉要的对话框，并把选择交回去。
// 未登录时 current() 是 null，抽屉继续用本机 localStorage。空数组是已登录的空账号。
(function () {
  var KEY = 'linger_custom_commands_v1';
  var loggedIn = false;
  var known = false;
  var commands = [];
  var signature = '';
  var listeners = [];
  var dialogMode = '';
  var noteTimer = 0;

  function invoke(cmd, args) {
    var internals = window.__TAURI_INTERNALS__;
    if (!internals || typeof internals.invoke !== 'function') {
      return Promise.reject(new Error('桌面命令还没准备好'));
    }
    return internals.invoke(cmd, args || {});
  }

  function messageOf(error) {
    if (!error) return '没写上';
    if (typeof error === 'string') return error;
    return error.message || '没写上';
  }

  function rawLocalTexts() {
    try {
      var raw = localStorage.getItem(KEY);
      if (!raw) return [];
      var parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      return parsed.map(function (item) {
        return item && typeof item.text === 'string' ? item.text.trim() : '';
      }).filter(Boolean);
    } catch (e) {
      return [];
    }
  }

  function current() {
    if (!known || !loggedIn) return null;
    return commands.map(function (item) {
      return { id: item.id, text: item.text };
    });
  }

  function notify() {
    var next = current();
    listeners.forEach(function (fn) {
      try { fn(next); } catch (e) {}
    });
  }

  function showNote(text) {
    if (!text) return;
    var note = document.getElementById('linger-cmd-note');
    if (!note) return;
    note.textContent = text;
    note.hidden = false;
    clearTimeout(noteTimer);
    noteTimer = setTimeout(function () { note.hidden = true; }, 3200);
  }

  function hideDialog() {
    dialogMode = '';
    var root = document.getElementById('linger-cmd-dialog');
    if (root) root.hidden = true;
  }

  function showDialog(mode, copy, primary, secondary) {
    var root = document.getElementById('linger-cmd-dialog');
    if (!root) return;
    dialogMode = mode;
    root.querySelector('[data-copy]').textContent = copy;
    root.querySelector('[data-primary]').textContent = primary;
    root.querySelector('[data-secondary]').textContent = secondary;
    root.hidden = false;
  }

  function showConflict() {
    if (dialogMode === 'conflict') return;
    showDialog('conflict', '账号上的快捷指令和这台电脑上的不一样。', '用账号上的', '用这台电脑的');
  }

  function showImport() {
    if (dialogMode === 'import') return;
    showDialog('import', '要把这台电脑上的快捷指令导入这个账号吗？', '导入', '先不导入');
  }

  function apply(state) {
    if (!state || typeof state !== 'object') return;
    var nextSig = JSON.stringify({
      loggedIn: !!state.loggedIn,
      commands: state.commands || null,
      phase: state.phase || '',
      error: state.error || '',
      conflict: !!state.conflict,
      importOffer: !!state.importOffer,
      rev: state.rev || 0
    });
    if (nextSig === signature) return;
    signature = nextSig;
    known = true;
    loggedIn = !!state.loggedIn;
    commands = loggedIn && Array.isArray(state.commands) ? state.commands : [];
    notify();
    if (state.error) showNote(state.error);
    if (state.conflict) showConflict();
    else if (state.importOffer) showImport();
    else hideDialog();
  }

  function refresh() {
    return invoke('quick_commands_state').then(apply).catch(function () {});
  }

  function chooseConflict(choice) {
    hideDialog();
    invoke('quick_commands_resolve', { choice: choice }).then(apply).catch(function (error) {
      showNote(messageOf(error));
    });
  }

  function chooseImport(accept) {
    hideDialog();
    invoke('quick_commands_import', { accept: !!accept }).then(apply).catch(function (error) {
      showNote(messageOf(error));
    });
  }

  function noteLocal(list) {
    var texts = (list || []).map(function (item) {
      return item && typeof item.text === 'string' ? item.text.trim() : '';
    }).filter(Boolean);
    return invoke('quick_commands_bind_local', { texts: texts }).then(apply).catch(function () {});
  }

  function save(list) {
    var payload = (list || []).map(function (item) {
      return { id: item && item.id ? String(item.id) : '', text: item && item.text ? String(item.text) : '' };
    });
    return invoke('quick_commands_save', { commands: payload }).then(apply).catch(function (error) {
      showNote(messageOf(error));
    });
  }

  function install() {
    var style = document.createElement('style');
    style.textContent = [
      '#linger-cmd-note{position:fixed;z-index:80;left:50%;bottom:28px;transform:translateX(-50%);',
      'max-width:420px;padding:10px 14px;border-radius:12px;background:#1c1c1c;color:#fff;',
      'font:13px/1.4 sans-serif;box-shadow:0 8px 24px rgba(0,0,0,.18)}',
      '#linger-cmd-dialog{position:fixed;inset:0;z-index:70}',
      '#linger-cmd-dialog[hidden]{display:none!important}',
      '.linger-cmd-dialog__veil{position:absolute;inset:0;background:rgba(0,0,0,.28)}',
      '.linger-cmd-dialog__card{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);',
      'width:min(420px,calc(100% - 32px));padding:18px;border-radius:16px;background:#fff;color:#1c1c1c;',
      'box-shadow:0 16px 40px rgba(0,0,0,.2);font:14px/1.5 sans-serif}',
      '.linger-cmd-dialog__card p{margin:0 0 14px}',
      '.linger-cmd-dialog__actions{display:flex;gap:8px;justify-content:flex-end}',
      '.linger-cmd-dialog__actions button{border:0;border-radius:10px;padding:8px 12px;cursor:pointer;',
      'background:#f2f2f2;color:#1c1c1c;font:inherit}',
      '.linger-cmd-dialog__actions button[data-primary]{background:#1c1c1c;color:#fff}'
    ].join('');
    document.documentElement.appendChild(style);

    var note = document.createElement('div');
    note.id = 'linger-cmd-note';
    note.hidden = true;
    document.documentElement.appendChild(note);

    var root = document.createElement('div');
    root.id = 'linger-cmd-dialog';
    root.hidden = true;
    root.innerHTML = '<div class="linger-cmd-dialog__veil" data-dismiss></div>' +
      '<div class="linger-cmd-dialog__card" role="dialog" aria-modal="true">' +
      '<p data-copy></p><div class="linger-cmd-dialog__actions">' +
      '<button type="button" data-secondary></button>' +
      '<button type="button" data-primary></button></div></div>';
    document.documentElement.appendChild(root);
    root.addEventListener('click', function (ev) {
      var target = ev.target;
      if (!(target instanceof Element)) return;
      if (target.closest('[data-dismiss]')) {
        if (dialogMode === 'import') chooseImport(false);
        else chooseConflict('server');
        return;
      }
      if (target.closest('[data-secondary]')) {
        if (dialogMode === 'import') chooseImport(false);
        else chooseConflict('local');
        return;
      }
      if (target.closest('[data-primary]')) {
        if (dialogMode === 'import') chooseImport(true);
        else chooseConflict('server');
      }
    });
    document.addEventListener('keydown', function (ev) {
      if (ev.key !== 'Escape' || !dialogMode) return;
      ev.preventDefault();
      if (dialogMode === 'import') chooseImport(false);
      else chooseConflict('server');
    });
  }

  window.lingerQuickCommands = {
    current: current,
    noteLocal: noteLocal,
    subscribe: function (fn) {
      if (typeof fn === 'function') listeners.push(fn);
      if (known) fn(current());
    },
    save: save
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', install);
  } else {
    install();
  }
  invoke('quick_commands_bind_local', { texts: rawLocalTexts() })
    .then(apply)
    .catch(function () {})
    .then(refresh);
  setInterval(refresh, 1000);
})();
