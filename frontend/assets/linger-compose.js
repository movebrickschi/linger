/* 桌面「新建会话」：Grok 和 Cursor 共用这一页。项目、模型、模式、第一句和图片的交互一样。
   模式清单、模型来源和创建命令按客户端分开。只从左下角「新建会话」打开。
   项目和模型都是自绘下拉，不用系统 select。 */
(function () {
  if (window.lingerOpenGrokCompose) return;

  var KEY = "linger.desktop.grokCompose.v1";
  var KEY_CURSOR = "linger.desktop.cursorCompose.v1";
  var MODES = [
    { id: "default", label: "正常" },
    { id: "plan", label: "计划" },
    { id: "auto", label: "自动" },
    { id: "bypassPermissions", label: "始终批准" }
  ];
  var CURSOR_MODES = [
    { id: "agent", label: "Agent" },
    { id: "plan", label: "Plan" },
    { id: "chat", label: "Ask" }
  ];

  var loadToken = 0;
  var openGen = 0;
  var branchReq = 0;
  var branchApplied = 0;
  var choiceTouched = false;
  var retainedCreations = new Map();
  var CATALOG_KEY = "linger.desktop.grokComposeCatalog.v1";
  var CATALOG_CURSOR = "linger.desktop.cursorComposeCatalog.v1";
  var chatgptCatalogs = new Map();
  var CHATGPT_CATALOG_MAX_AGE = 5 * 60 * 1000;
  var CHATGPT_CATALOG_RECHECK = 30 * 1000;
  var MAX_IMAGES = 8;
  var MAX_IMAGE_BYTES = 9 * 1024 * 1024;
  var MAX_IMAGE_CHARS = 12 * 1024 * 1024;
  var EXT_MIME = {
    png: "image/png",
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    gif: "image/gif",
    webp: "image/webp",
    bmp: "image/bmp",
    tif: "image/tiff",
    tiff: "image/tiff"
  };

  var state = {
    engine: "grok",
    cwd: "",
    currentKey: "",
    paths: [],
    branches: {},
    models: [],
    modes: [],
    model: "",
    effort: "",
    transport: "desktop",
    params: {},
    maxMode: false,
    clientId: "",
    modelsReady: false,
    modelsLoading: false,
    mode: "bypassPermissions",
    busy: false,
    reading: 0,
    dropDepth: 0,
    images: [],
    firstDelivery: null,
    getQuickCommands: null,
    onCreated: null,
    onToast: null
  };

  var root = null;
  var nodes = {};

  function invoke(cmd, args) {
    var internals = window.__TAURI_INTERNALS__;
    if (!internals || typeof internals.invoke !== "function") {
      return Promise.reject(new Error("桌面通道还没准备好"));
    }
    return internals.invoke(cmd, args || {});
  }

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  function keyOf(path) {
    var value = String(path || "").trim().replace(/\\/g, "/");
    if (value.slice(0, 4) === "//?/") value = value.slice(4);
    return value.replace(/\/+$/, "").toLowerCase();
  }

  function labelOf(path) {
    var parts = String(path || "").replace(/\\/g, "/").split("/").filter(Boolean);
    return parts[parts.length - 1] || String(path || "");
  }

  function cleanBranch(raw) {
    var branch = String(raw || "").trim();
    if (!branch || branch.length > 240 || /[\u0000-\u001f]/.test(branch)) return "";
    return branch;
  }

  function choiceLabel(path) {
    var name = labelOf(path);
    var branch = cleanBranch(state.branches[keyOf(path)]);
    return branch ? name + " · " + branch : name;
  }

  function refreshBranches() {
    var gen = openGen;
    var ticket = ++branchReq;
    invoke("linger_workspace_branches", { paths: state.paths.slice() }).then(function (map) {
      if (gen !== openGen || ticket < branchApplied) return;
      branchApplied = ticket;
      var raw = map && typeof map === "object" ? map : {};
      var next = {};
      Object.keys(raw).forEach(function (key) {
        var branch = cleanBranch(raw[key]);
        if (branch) next[keyOf(key)] = branch;
      });
      state.branches = next;
      renderProjects();
      syncSend();
    }).catch(function () {});
  }

  function isCursor() {
    return state.engine === "cursor";
  }

  function isChatgpt() {
    return state.engine === "chatgpt";
  }

  function isClaude() {
    return state.engine === "claude";
  }

  function isKiro() {
    return state.engine === "kiro" || state.engine === "kiro-ide";
  }

  function isAntigravity() {
    return state.engine === "antigravity";
  }

  /** Claude / Kiro 共用 ACP 创建入口，选项以各自客户端返回为准。 */
  function isAcpCli() {
    return isClaude() || isKiro();
  }

  function modeList() {
    return isCursor() ? CURSOR_MODES : state.engine === "grok" ? MODES : state.modes;
  }

  function defaultMode() {
    return isCursor() ? "agent" : state.engine === "grok" ? "bypassPermissions" : "";
  }

  function storageKey() {
    return isCursor() ? KEY_CURSOR : state.engine === "grok" ? KEY : KEY + ":" + state.engine;
  }

  function catalogStorageKey() {
    return isCursor() ? CATALOG_CURSOR : state.engine === "grok" ? CATALOG_KEY : CATALOG_KEY + ":" + state.engine;
  }

  function loadLast() {
    var empty = { model: "", effort: "", mode: defaultMode(), params: {}, maxMode: false, transport: "desktop" };
    try {
      var saved = JSON.parse(localStorage.getItem(storageKey()) || "null");
      if (!saved || typeof saved !== "object") return empty;
      return {
        model: saved.model || "",
        effort: saved.effort || "",
        transport: saved.transport === "silent" ? "silent" : "desktop",
        mode: saved.mode || defaultMode(),
        params: saved.params && typeof saved.params === "object" ? saved.params : {},
        maxMode: saved.maxMode === true
      };
    } catch (e) {
      return empty;
    }
  }

  function saveLast() {
    try {
      if (isCursor()) {
        localStorage.setItem(storageKey(), JSON.stringify({
          model: state.model,
          mode: state.mode,
          params: state.params || {},
          maxMode: !!state.maxMode
        }));
        return;
      }
      var label = modelLabelOf(state.model) || state.model;
      var effortLabel = state.effort || "";
      var efforts = effortsOf(state.model);
      for (var i = 0; i < efforts.length; i++) {
        if (efforts[i].id === state.effort) effortLabel = efforts[i].label || efforts[i].id;
      }
      var remembered = {
        model: state.model,
        effort: state.effort,
        modelLabel: label,
        effortLabel: effortLabel
      };
      localStorage.setItem(storageKey(), JSON.stringify({
        model: state.model,
        effort: state.effort,
        mode: state.mode,
        params: state.params,
        transport: isChatgpt() ? state.transport : undefined
      }));
      if (state.engine === "grok") {
        localStorage.setItem("linger.desktop.grokModel.v1", JSON.stringify(remembered));
      }
    } catch (e) {}
  }

  function loadCatalogCache() {
    try {
      var saved = JSON.parse(localStorage.getItem(catalogStorageKey()) || "null");
      if (!saved || !Array.isArray(saved.models) || !saved.models.length) return null;
      return saved;
    } catch (e) {
      return null;
    }
  }

  function saveCatalogCache() {
    if (isChatgpt() || !state.models.length) return;
    try {
      localStorage.setItem(catalogStorageKey(), JSON.stringify({
        models: state.models,
        modes: state.modes,
        model: state.model,
        effort: state.effort
      }));
    } catch (e) {}
  }

  function rememberChatgptCatalog(transport, payload) {
    if (payload?.ok === true && !payload.cached && typeof payload.catalogScope === "string" &&
        Array.isArray(payload.models) && payload.models.length) {
      var now = performance.now();
      chatgptCatalogs.set(transport, { payload: payload, at: now, checkedAt: now });
    } else {
      chatgptCatalogs.delete(transport);
    }
  }

  function refreshChatgptCatalog(transport, cached) {
    var now = performance.now();
    if (cached.refreshing || now - cached.checkedAt < CHATGPT_CATALOG_RECHECK) return;
    cached.checkedAt = now;
    cached.refreshing = true;
    // The next dialog can use the refreshed catalog. Keep the current selection stable.
    invoke("linger_compose_catalog", { engine: "chatgpt", transport: transport }).then(function (payload) {
      if (chatgptCatalogs.get(transport) === cached && payload?.catalogScope) {
        rememberChatgptCatalog(transport, payload);
      }
    }).catch(function () {}).finally(function () {
      cached.refreshing = false;
    });
  }

  function effortsOf(modelName) {
    for (var i = 0; i < state.models.length; i++) {
      if (state.models[i].name === modelName) return state.models[i].efforts || [];
    }
    return [];
  }

  function snapEffort(modelName, want) {
    var efforts = effortsOf(modelName);
    if (!efforts.length) {
      state.effort = "";
      return;
    }
    for (var i = 0; i < efforts.length; i++) {
      if (want && efforts[i].id === want) {
        state.effort = want;
        return;
      }
    }
    var fallback = efforts[0];
    for (var j = 0; j < efforts.length; j++) {
      if (efforts[j].default) {
        fallback = efforts[j];
        break;
      }
    }
    state.effort = fallback ? fallback.id : "";
  }

  function addPath(path) {
    var trimmed = String(path || "").trim();
    if (!trimmed) return;
    var key = keyOf(trimmed);
    for (var i = 0; i < state.paths.length; i++) {
      if (keyOf(state.paths[i]) === key) return;
    }
    state.paths.push(trimmed);
    state.paths.sort(function (a, b) {
      return labelOf(a).localeCompare(labelOf(b), "zh");
    });
  }

  function setStatus(text, isError) {
    nodes.status.hidden = !text;
    nodes.status.textContent = text || "";
    nodes.status.classList.toggle("is-error", !!isError);
  }

  function extOf(name) {
    var matched = String(name || "").toLowerCase().match(/\.([a-z0-9]+)$/);
    return matched ? matched[1] : "";
  }

  function canonicalMime(type) {
    var bare = String(type || "").split(";")[0].trim().toLowerCase();
    if (bare === "image/jpg" || bare === "image/jpeg") return "image/jpeg";
    if (bare === "image/x-tiff" || bare === "image/tiff") return "image/tiff";
    if (bare === "image/png" || bare === "image/gif" || bare === "image/webp" || bare === "image/bmp") {
      return bare;
    }
    return "";
  }

  function mimeOfFile(file) {
    return canonicalMime(file && file.type) || canonicalMime(EXT_MIME[extOf(file && file.name)] || "");
  }

  function looksLikeImage(file) {
    if (!file) return false;
    if (mimeOfFile(file)) return true;
    return String(file.type || "").toLowerCase().indexOf("image/") === 0;
  }

  function readAsDataUrl(file) {
    return new Promise(function (resolve, reject) {
      var reader = new FileReader();
      reader.onload = function () { resolve(String(reader.result || "")); };
      reader.onerror = function () { reject(new Error("读图片失败")); };
      reader.readAsDataURL(file);
    });
  }

  function splitDataUrl(url) {
    var mark = ";base64,";
    var at = String(url || "").indexOf(mark);
    if (at < 0) return "";
    return url.slice(at + mark.length).replace(/\s/g, "");
  }

  function imageRecord(name, mime, data) {
    if (!data) throw new Error("读不到图片数据");
    if (data.length > MAX_IMAGE_CHARS) throw new Error("单张图片不超过 9MB");
    return {
      name: name || "image",
      mimeType: mime,
      data: data
    };
  }

  function transcodeToJpeg(file) {
    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(file);
      var img = new Image();
      img.onload = function () {
        var canvas = document.createElement("canvas");
        canvas.width = img.naturalWidth || img.width;
        canvas.height = img.naturalHeight || img.height;
        var ctx = canvas.getContext("2d");
        if (!ctx || !canvas.width || !canvas.height) {
          URL.revokeObjectURL(url);
          reject(new Error("这张图读不了，请换 png 或 jpeg"));
          return;
        }
        ctx.drawImage(img, 0, 0);
        URL.revokeObjectURL(url);
        canvas.toBlob(function (blob) {
          if (!blob) {
            reject(new Error("这张图读不了，请换 png 或 jpeg"));
            return;
          }
          if (blob.size > MAX_IMAGE_BYTES) {
            reject(new Error("单张图片不超过 9MB"));
            return;
          }
          readAsDataUrl(blob).then(function (dataUrl) {
            var base = String(file.name || "image").replace(/\.[^.]+$/, "") || "image";
            resolve(imageRecord(base + ".jpg", "image/jpeg", splitDataUrl(dataUrl)));
          }, reject);
        }, "image/jpeg", 0.92);
      };
      img.onerror = function () {
        URL.revokeObjectURL(url);
        reject(new Error("这张图读不了，请换 png 或 jpeg"));
      };
      img.src = url;
    });
  }

  function normalizeImageFile(file) {
    if (file.size && file.size > MAX_IMAGE_BYTES) {
      return Promise.reject(new Error("单张图片不超过 9MB"));
    }
    var mime = mimeOfFile(file);
    if (mime) {
      return readAsDataUrl(file).then(function (url) {
        var ext = EXT_MIME[extOf(file.name)] ? extOf(file.name) : "";
        if (ext === "jpeg") ext = "jpg";
        if (ext === "tif") ext = "tiff";
        var name = file.name || ("image." + (ext || "png"));
        return imageRecord(name, mime, splitDataUrl(url));
      });
    }
    if (String(file.type || "").toLowerCase().indexOf("image/") === 0) {
      return transcodeToJpeg(file);
    }
    return Promise.reject(new Error("只接受 png、jpeg、gif、webp、bmp 或 tiff"));
  }

  function renderImages() {
    if (!nodes.images) return;
    nodes.images.replaceChildren();
    nodes.images.hidden = !state.images.length;
    state.images.forEach(function (img, index) {
      var chip = el("div", "linger-compose__shot");
      var pic = el("img", "linger-compose__shot-img");
      pic.src = "data:" + img.mimeType + ";base64," + img.data;
      pic.alt = img.name || "图片";
      var rm = el("button", "linger-compose__shot-x", "×");
      rm.type = "button";
      rm.disabled = state.busy || !!state.firstDelivery;
      rm.setAttribute("aria-label", "移除图片");
      rm.setAttribute("data-tauri-no-drag-region", "");
      rm.addEventListener("click", function (event) {
        event.preventDefault();
        event.stopPropagation();
        if (state.busy || state.firstDelivery) return;
        state.images.splice(index, 1);
        renderImages();
        syncSend();
      });
      chip.title = img.name || "图片";
      chip.setAttribute("role", "button");
      chip.tabIndex = 0;
      chip.setAttribute("aria-label", "查看" + (img.name || "图片"));
      chip.append(pic, rm);
      nodes.images.appendChild(chip);
    });
  }

  function addImageFiles(fileList) {
    if (state.busy || state.firstDelivery || !fileList || !fileList.length) return;
    var pictures = Array.prototype.filter.call(fileList, looksLikeImage);
    if (!pictures.length) {
      setStatus("只接受图片。", true);
      return;
    }
    var room = MAX_IMAGES - state.images.length;
    if (room <= 0) {
      setStatus("一次最多 8 张图片。", true);
      return;
    }
    var batch = pictures.slice(0, room);
    var overflow = pictures.length > room;
    var failures = 0;
    if (overflow) setStatus("一次最多 8 张图片。", true);
    var gen = openGen;
    batch.forEach(function (file) {
      state.reading += 1;
      syncSend();
      normalizeImageFile(file).then(function (image) {
        if (gen !== openGen) return;
        if (state.images.length >= MAX_IMAGES) {
          setStatus("一次最多 8 张图片。", true);
          return;
        }
        state.images.push(image);
        renderImages();
      }).catch(function (err) {
        if (gen !== openGen) return;
        failures += 1;
        setStatus(String(err && err.message || err || "这张图加不上"), true);
      }).then(function () {
        if (gen !== openGen) return;
        state.reading = Math.max(0, state.reading - 1);
        if (state.reading === 0 && !failures && !overflow) {
          var current = nodes.status && nodes.status.textContent || "";
          if (current.indexOf("图片") >= 0) setStatus("");
        }
        syncSend();
      });
    });
  }

  function fileFromDataUrl(url, name) {
    var mark = ";base64,";
    var raw = String(url || "");
    var at = raw.indexOf(mark);
    if (at < 0 || raw.indexOf("data:image/") !== 0) return null;
    var mime = canonicalMime(raw.slice(5, at).split(";")[0]);
    var b64 = raw.slice(at + mark.length).replace(/\s/g, "");
    if (!mime || !b64 || b64.length > MAX_IMAGE_CHARS) return null;
    var bin;
    try { bin = atob(b64); } catch (e) { return null; }
    if (bin.length > MAX_IMAGE_BYTES) return null;
    var bytes = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    var ext = mime === "image/jpeg" ? "jpg" : mime.slice(mime.indexOf("/") + 1);
    try {
      return new File([bytes], name || ("paste." + ext), { type: mime });
    } catch (e2) {
      return null;
    }
  }

  function filesFromClipboard(data) {
    var files = [];
    var items = data && data.items;
    if (items) {
      for (var i = 0; i < items.length; i++) {
        var item = items[i];
        if (item.kind === "file" && String(item.type || "").indexOf("image/") === 0) {
          var file = item.getAsFile && item.getAsFile();
          if (file) files.push(file);
        }
      }
    }
    if (files.length) return files;
    var html = "";
    try { html = data.getData("text/html") || ""; } catch (e) {}
    if (!html || html.length > 2000000 || !/<img[\s>]/i.test(html)) return files;
    var doc = new DOMParser().parseFromString(html, "text/html");
    var imgs = doc.querySelectorAll("img[src^='data:image/']");
    for (var j = 0; j < imgs.length; j++) {
      var pasted = fileFromDataUrl(imgs[j].getAttribute("src"), "paste-" + Date.now() + "-" + j + ".png");
      if (pasted) files.push(pasted);
    }
    return files;
  }

  function insertAtCursor(el, text) {
    if (!el || !text) return;
    var start = el.selectionStart || 0;
    var end = el.selectionEnd || 0;
    var value = el.value || "";
    el.value = value.slice(0, start) + text + value.slice(end);
    var pos = start + text.length;
    try { el.setSelectionRange(pos, pos); } catch (e) {}
  }

  function onPaste(event) {
    if (state.busy) return;
    var data = event.clipboardData;
    if (!data) return;
    var files = filesFromClipboard(data);
    if (!files.length) return;
    event.preventDefault();
    var plain = "";
    try { plain = data.getData("text/plain") || ""; } catch (e) {}
    if (plain) {
      if (event.target === nodes.text) insertAtCursor(nodes.text, plain);
      else nodes.text.value = (nodes.text.value || "") + plain;
    }
    addImageFiles(files);
    syncSend();
  }

  function hasOpening() {
    return !!((nodes.text && nodes.text.value.trim()) || state.images.length);
  }

  function sendLabel() {
    if (state.busy) return "正在创建";
    if (state.firstDelivery) return state.firstDelivery.pending.deliveryUnknown ? "核对发送状态" : "重试首句";
    if (state.reading) return "正在读取图片…";
    if (!isChatgpt() && !isAcpCli() && !state.modelsReady && !state.model) return "加载模型…";
    return hasOpening() ? "创建并发送" : "创建会话";
  }

  function syncSend() {
    nodes.send.disabled = !!state.busy || state.reading > 0 || !state.modelsReady;
    nodes.send.textContent = sendLabel();
    window.lingerInteractions?.busy(nodes.send, !!state.busy || state.reading > 0 || (!state.modelsReady && state.modelsLoading));
    nodes.cancel.disabled = false;
    nodes.closeBtn.disabled = false;
    var locked = !!state.busy || !!state.firstDelivery;
    nodes.text.disabled = locked;
    if (nodes.addImage) nodes.addImage.disabled = locked;
    nodes.commandTrigger.disabled = locked;
    if (locked) closeCommandList();
    if (nodes.projectTrigger) nodes.projectTrigger.disabled = locked;
    if (nodes.transports) Array.from(nodes.transports.querySelectorAll("button")).forEach(function (button) { button.disabled = locked; });
    if (nodes.modelTrigger) {
      nodes.modelTrigger.disabled = locked || !state.modelsReady || (!state.models.length && !isCursor());
    }
    if (state.busy) {
      closeProjectMenu();
      closeModelMenu();
    }
  }

  function revealSelected(list) {
    var on = list.querySelector(".is-on");
    if (!on || typeof on.scrollIntoView !== "function") return;
    try {
      on.scrollIntoView({ block: "nearest", inline: "nearest" });
    } catch (e) {
      on.scrollIntoView(false);
    }
  }

  function renderProjects() {
    if (!nodes.projectMenu || !nodes.projectLabel) {
      syncSend();
      return;
    }
    nodes.projectMenu.replaceChildren();
    var selected = keyOf(state.cwd);
    nodes.projectLabel.textContent = state.cwd ? choiceLabel(state.cwd) : "选择项目分组";
    nodes.projectTrigger.title = state.cwd
      ? (cleanBranch(state.branches[keyOf(state.cwd)])
        ? state.cwd + " · " + cleanBranch(state.branches[keyOf(state.cwd)])
        : state.cwd)
      : "";
    if (!state.paths.length) {
      nodes.projectMenu.appendChild(el(
        "div",
        "linger-compose__menu-empty",
        "还没有记下项目。选下面的其他目录。"
      ));
    }
    state.paths.forEach(function (path) {
      var item = el("button", "linger-compose__option linger-compose__option--project");
      item.type = "button";
      item.setAttribute("role", "option");
      item.setAttribute("data-tauri-no-drag-region", "");
      if (keyOf(path) === selected) {
        item.classList.add("is-on");
        item.setAttribute("aria-selected", "true");
      } else {
        item.setAttribute("aria-selected", "false");
      }
      var nameRow = el("span", "linger-compose__option-name");
      nameRow.appendChild(el("span", "linger-compose__option-title", choiceLabel(path)));
      if (state.currentKey && keyOf(path) === state.currentKey) {
        nameRow.appendChild(el("span", "linger-compose__tag", "当前"));
      }
      item.appendChild(nameRow);
      item.appendChild(el("span", "linger-compose__option-path", path));
      item.addEventListener("click", function (event) {
        event.preventDefault();
        event.stopPropagation();
        if (state.busy) return;
        state.cwd = path;
        renderProjects();
        closeProjectMenu();
        if (isCursor()) loadModels(openGen);
      });
      nodes.projectMenu.appendChild(item);
    });
    if (state.paths.length) nodes.projectMenu.appendChild(el("div", "linger-compose__menu-rule"));
    var browse = el("button", "linger-compose__option linger-compose__option--browse", "其他目录…");
    browse.type = "button";
    browse.setAttribute("role", "option");
    browse.setAttribute("data-tauri-no-drag-region", "");
    browse.addEventListener("click", function (event) {
      event.preventDefault();
      event.stopPropagation();
      if (state.busy) return;
      closeProjectMenu();
      browseFolder();
    });
    nodes.projectMenu.appendChild(browse);
    if (!nodes.projectMenu.hidden) {
      placeMenu(nodes.projectTrigger, nodes.projectMenu, 280);
      revealSelected(nodes.projectMenu);
    }
    syncSend();
  }

  function renderModes() {
    nodes.modes.replaceChildren();
    modeList().forEach(function (mode) {
      var chip = el("button", "linger-compose__chip", mode.label);
      chip.type = "button";
      chip.dataset.mode = mode.id;
      chip.setAttribute("aria-pressed", String(mode.id === state.mode));
      if (mode.id === state.mode) chip.classList.add("is-on");
      chip.disabled = state.busy;
      chip.addEventListener("click", function () {
        if (state.busy) return;
        choiceTouched = true;
        state.mode = mode.id;
        renderModes();
      });
      nodes.modes.appendChild(chip);
    });
    nodes.modeHeading.hidden = nodes.modes.hidden = !modeList().length;
  }

  function renderTransport() {
    if (!nodes.transportBlock) return;
    nodes.transportBlock.hidden = !isChatgpt();
    if (!isChatgpt()) return;
    nodes.transports.replaceChildren();
    [{ id: "desktop", label: "桌面兼容" }, { id: "silent", label: "静默后台" }].forEach(function (item) {
      var chip = el("button", "linger-compose__chip", item.label);
      chip.type = "button";
      chip.setAttribute("aria-pressed", item.id === state.transport ? "true" : "false");
      chip.setAttribute("data-chatgpt-transport", item.id);
      chip.classList.toggle("is-on", item.id === state.transport);
      chip.disabled = !!state.busy;
      chip.addEventListener("click", function () {
        if (state.busy) return;
        var hadFocus = document.activeElement === chip;
        if (state.transport === item.id) return;
        state.transport = item.id;
        state.models = [];
        state.model = "";
        state.effort = "";
        state.params = {};
        saveLast();
        syncOwnedChrome();
        renderEfforts();
        loadModels(openGen);
        syncSend();
        if (hadFocus) nodes.transports.querySelector('[data-chatgpt-transport="' + item.id + '"]').focus();
      });
      nodes.transports.appendChild(chip);
    });
    nodes.transportNote.textContent = state.transport === "silent"
      ? "后台运行，保持桌面窗口不动。"
      : "通过 ChatGPT 桌面窗口发送。";
  }

  function modelLabelOf(name) {
    for (var i = 0; i < state.models.length; i++) {
      if (state.models[i].name === name) return state.models[i].label || state.models[i].name;
    }
    return "";
  }

  function closeProjectMenu() {
    if (!nodes.projectMenu || nodes.projectMenu.hidden) return;
    nodes.projectMenu.hidden = true;
    if (nodes.projectField) nodes.projectField.classList.remove("is-open");
    if (nodes.projectTrigger) nodes.projectTrigger.setAttribute("aria-expanded", "false");
  }

  function closeModelMenu() {
    if (!nodes.modelMenu || nodes.modelMenu.hidden) return;
    nodes.modelMenu.hidden = true;
    if (nodes.modelField) nodes.modelField.classList.remove("is-open");
    if (nodes.modelTrigger) nodes.modelTrigger.setAttribute("aria-expanded", "false");
  }

  function closeCommandList(restoreFocus) {
    if (nodes.commandList.hidden) return;
    nodes.commandList.hidden = true;
    nodes.commandTrigger.setAttribute("aria-expanded", "false");
    if (restoreFocus) nodes.commandTrigger.focus();
  }

  function openCommandList() {
    if (nodes.commandTrigger.disabled || !state.getQuickCommands) return;
    closeProjectMenu();
    closeModelMenu();
    var items = state.getQuickCommands();
    var commands = Array.isArray(items) ? items.filter(function (item) {
      return item && typeof item.text === "string" && item.text.trim();
    }) : [];
    nodes.commandList.replaceChildren(el("p", "linger-compose__menu-empty",
      commands.length ? "选择指令填入第一句。" : "还没有快捷指令。"));
    commands.forEach(function (item) {
      var button = el("button", "linger-compose__option linger-compose__command");
      button.type = "button";
      button.append(el("span", "linger-compose__command-text", item.text));
      button.addEventListener("click", function () {
        if (nodes.commandTrigger.disabled) return;
        closeCommandList();
        var input = nodes.text;
        if (input.value && !input.value.endsWith("\n")) input.value += "\n";
        input.value += item.text;
        input.focus();
        input.setSelectionRange(input.value.length, input.value.length);
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
      nodes.commandList.appendChild(button);
    });
    nodes.commandList.hidden = false;
    nodes.commandList.scrollTop = 0;
    nodes.commandTrigger.setAttribute("aria-expanded", "true");
    (nodes.commandList.querySelector("button") || nodes.commandList).focus();
  }

  function placeMenu(trigger, menu, limit) {
    var rect = trigger.getBoundingClientRect();
    var space = Math.max(80, window.innerHeight - rect.bottom - 12);
    menu.style.left = rect.left + "px";
    menu.style.top = (rect.bottom + 4) + "px";
    menu.style.width = rect.width + "px";
    menu.style.maxHeight = Math.min(limit || 200, space) + "px";
  }

  function placeModelMenu() {
    placeMenu(nodes.modelTrigger, nodes.modelMenu, 200);
  }

  function openProjectMenu() {
    if (state.busy || !nodes.projectMenu) return;
    closeCommandList();
    closeModelMenu();
    nodes.projectMenu.hidden = false;
    nodes.projectField.classList.add("is-open");
    nodes.projectTrigger.setAttribute("aria-expanded", "true");
    placeMenu(nodes.projectTrigger, nodes.projectMenu, 280);
    revealSelected(nodes.projectMenu);
  }

  function openModelMenu() {
    if (state.busy || !state.modelsReady || (!state.models.length && !isCursor())) return;
    closeCommandList();
    closeProjectMenu();
    nodes.modelMenu.hidden = false;
    nodes.modelField.classList.add("is-open");
    nodes.modelTrigger.setAttribute("aria-expanded", "true");
    placeModelMenu();
    revealSelected(nodes.modelMenu);
  }

  function setModelLoading(on) {
    if (!nodes.modelTrigger) return;
    nodes.modelTrigger.classList.toggle("is-loading", !!on);
    if (on) nodes.modelTrigger.setAttribute("aria-busy", "true");
    else nodes.modelTrigger.removeAttribute("aria-busy");
  }

  function appendModelOption(name, label) {
    var item = el("button", "linger-compose__option", label);
    item.type = "button";
    item.dataset.model = name;
    item.setAttribute("role", "option");
    if (name === state.model) {
      item.classList.add("is-on");
      item.setAttribute("aria-selected", "true");
    } else {
      item.setAttribute("aria-selected", "false");
    }
    item.addEventListener("click", function (event) {
      event.preventDefault();
      event.stopPropagation();
      if (state.busy) return;
      choiceTouched = true;
      if (name !== state.model) {
        state.model = name;
        if (isCursor()) {
          if (!name) {
            state.params = {};
            state.maxMode = false;
          } else {
            applyCursorChoice(state.maxMode, state.params);
          }
          renderEfforts();
        } else {
          snapEffort(name, state.effort);
          snapExtraParams();
          renderEfforts();
        }
      }
      renderModelList();
      closeModelMenu();
    });
    nodes.modelMenu.appendChild(item);
  }

  function renderModelList() {
    nodes.modelMenu.replaceChildren();
    if (!state.modelsReady) {
      setModelLoading(state.modelsLoading);
      var pendingLabel = isCursor()
        ? (modelLabelOf(state.model) || state.model || "")
        : (state.model === "grok-4.7" ? "Grok 4.7"
          : state.model === "grok-4.7-build-fast" ? "Grok 4.7 Fast"
          : state.model === "grok-4.6" ? "Grok 4.6"
          : state.model === "grok-4.5" ? "Grok 4.5"
          : (state.model || ""));
      if (!isCursor() && pendingLabel && state.effort) pendingLabel += " · " + state.effort;
      nodes.modelLabel.textContent = pendingLabel || "正在读取模型…";
      closeModelMenu();
      syncSend();
      return;
    }
    setModelLoading(false);
    if (!state.models.length) {
      nodes.modelLabel.textContent = isCursor()
        ? "不指定（沿用窗口当前模型）"
        : (state.model || (state.engine === "grok" ? "不指定（用 Grok 默认）" : "客户端默认模型"));
      if (isCursor()) appendModelOption("", "不指定（沿用窗口当前模型）");
      else closeModelMenu();
      syncSend();
      return;
    }
    var known = !state.model || state.models.some(function (row) { return row.name === state.model; });
    if (!isCursor() && !state.models.some(function (row) { return row.name === state.model; })) {
      state.model = state.models[0].name;
      known = true;
    } else if (isCursor() && state.model && !known) {
      state.model = "";
      state.params = {};
      state.maxMode = false;
      renderEfforts();
    }
    nodes.modelLabel.textContent = state.model
      ? (modelLabelOf(state.model) || state.model)
      : (isCursor() ? "不指定（沿用窗口当前模型）" : (state.models[0] && (state.models[0].label || state.models[0].name)));
    if (isCursor()) appendModelOption("", "不指定（沿用窗口当前模型）");
    state.models.forEach(function (row) {
      appendModelOption(row.name, row.label || row.name);
    });
    syncSend();
  }

  function renderCursorParams() {
    var row = currentModel();
    var defs = row && Array.isArray(row.params) ? row.params : [];
    if (nodes.effortLabel) nodes.effortLabel.hidden = true;
    nodes.efforts.classList.add("linger-compose__params");
    nodes.efforts.replaceChildren();
    nodes.effortBlock.hidden = !defs.length;
    defs.forEach(function (def) {
      var values = Array.isArray(def.values) ? def.values : [];
      if (!values.length) return;
      var line = el("div", "linger-compose__param");
      line.appendChild(el("div", "linger-compose__param-name", def.name || def.id));
      if (def.tooltip) line.title = def.tooltip;
      var chips = el("div", "linger-compose__chips");
      values.forEach(function (item) {
        var chip = el("button", "linger-compose__chip", item.label || item.value);
        chip.type = "button";
        chip.disabled = state.busy;
        if (state.params[def.id] === item.value) chip.classList.add("is-on");
        chip.addEventListener("click", function () {
          if (state.busy) return;
          choiceTouched = true;
          var snapped = snapCursorParams(row, state.maxMode, state.params, { id: def.id, value: item.value });
          state.params = snapped.params;
          state.maxMode = snapped.maxMode;
          renderEfforts();
        });
        chips.appendChild(chip);
      });
      line.appendChild(chips);
      nodes.efforts.appendChild(line);
    });
    if (!nodes.efforts.childNodes.length) nodes.effortBlock.hidden = true;
  }

  function renderEfforts() {
    if (isCursor()) {
      renderCursorParams();
      return;
    }
    if (nodes.effortLabel) {
      nodes.effortLabel.hidden = false;
      nodes.effortLabel.textContent = currentModel()?.effortHeading || "推理档位";
    }
    if (nodes.efforts) nodes.efforts.classList.remove("linger-compose__params");
    var efforts = effortsOf(state.model);
    nodes.effortBlock.hidden = !efforts.length;
    nodes.efforts.replaceChildren();
    efforts.forEach(function (item) {
      var chip = el("button", "linger-compose__chip", item.label || item.id);
      chip.type = "button";
      chip.dataset.effort = item.id;
      chip.setAttribute("aria-pressed", String(item.id === state.effort));
      chip.disabled = state.busy;
      if (item.description) chip.title = item.description;
      if (item.id === state.effort) chip.classList.add("is-on");
      chip.addEventListener("click", function () {
        if (state.busy) return;
        choiceTouched = true;
        state.effort = item.id;
        renderEfforts();
      });
      nodes.efforts.appendChild(chip);
    });
    var row = currentModel();
    var defs = row && Array.isArray(row.params) ? row.params : [];
    defs.forEach(function (def) {
      if (!Array.isArray(def.values) || !def.values.length) return;
      var line = el("div", "linger-compose__param");
      line.appendChild(el("div", "linger-compose__param-name", def.name || def.id));
      var chips = el("div", "linger-compose__chips");
      def.values.forEach(function (item) {
        var chip = el("button", "linger-compose__chip", item.label || item.value);
        chip.type = "button";
        chip.dataset.paramId = def.id;
        chip.dataset.value = item.value;
        chip.disabled = state.busy;
        if (item.description) chip.title = item.description;
        chip.setAttribute("aria-pressed", String(state.params[def.id] === item.value));
        chip.classList.toggle("is-on", state.params[def.id] === item.value);
        chip.addEventListener("click", function () {
          if (state.busy) return;
          choiceTouched = true;
          state.params[def.id] = item.value;
          renderEfforts();
        });
        chips.appendChild(chip);
      });
      line.appendChild(chips);
      nodes.efforts.appendChild(line);
    });
    nodes.effortLabel.hidden = !efforts.length;
    nodes.effortBlock.hidden = !nodes.efforts.childNodes.length;
  }

  function snapExtraParams(payload) {
    var row = currentModel();
    var next = {};
    (row && row.params || []).forEach(function (def) {
      var values = def.values || [];
      var want = state.params[def.id];
      if (want == null && payload) want = payload[def.id];
      var hit = values.find(function (item) { return item.value === want; })
        || values.find(function (item) { return item.default; }) || values[0];
      if (hit) next[def.id] = hit.value;
    });
    state.params = next;
  }

  function setDialogOpen(open) {
    if (!root) return;
    if (window.lingerInteractions?.panel) {
      root.style.removeProperty("display");
      window.lingerInteractions.panel(root, open, {target: '.linger-compose', veil: '.linger-compose__veil'});
      return;
    }
    root.hidden = !open;
    root.style.setProperty("display", open ? "flex" : "none", "important");
  }

  function closeDialog() {
    openGen++;
    state.busy = false;
    state.reading = 0;
    state.dropDepth = 0;
    if (nodes.text) nodes.text.classList.remove("is-drop");
    closeProjectMenu();
    closeModelMenu();
    closeCommandList();
    setDialogOpen(false);
  }

  function bindDismiss(node) {
    var pressed = false;
    node.setAttribute("data-tauri-no-drag-region", "");
    node.addEventListener("pointerdown", function (event) {
      pressed = event.button === 0;
    });
    node.addEventListener("click", function (event) {
      var ok = pressed;
      pressed = false;
      event.preventDefault();
      event.stopPropagation();
      if (!ok) return;
      closeDialog();
    });
  }

  function ensureDom() {
    if (root) return;
    root = el("div", "linger-modal-overlay linger-compose-overlay");
    root.setAttribute("data-tauri-no-drag-region", "");
    var veil = el("div", "linger-compose__veil");
    veil.setAttribute("aria-hidden", "true");
    root.appendChild(veil);
    setDialogOpen(false);
    var modal = el("div", "linger-modal linger-compose");
    modal.setAttribute("data-tauri-no-drag-region", "");
    modal.setAttribute("role", "dialog");
    modal.setAttribute("aria-modal", "true");
    modal.setAttribute("aria-labelledby", "linger-compose-title");

    var header = el("div", "linger-modal__header");
    var title = el("div", "linger-compose__title", "新建会话");
    title.id = "linger-compose-title";
    nodes.closeBtn = el("button", "linger-modal__close", "×");
    nodes.closeBtn.type = "button";
    nodes.closeBtn.setAttribute("aria-label", "关闭");
    bindDismiss(nodes.closeBtn);
    header.append(title, nodes.closeBtn);

    nodes.body = el("div", "linger-modal__body linger-compose__body");
    var projectLabel = el("div", "linger-compose__label", "项目分组");
    nodes.projectField = el("div", "linger-compose__field");
    nodes.projectTrigger = el("button", "linger-compose__select");
    nodes.projectTrigger.type = "button";
    nodes.projectTrigger.setAttribute("data-tauri-no-drag-region", "");
    nodes.projectTrigger.setAttribute("aria-label", "项目分组");
    nodes.projectTrigger.setAttribute("aria-haspopup", "listbox");
    nodes.projectTrigger.setAttribute("aria-expanded", "false");
    nodes.projectLabel = el("span", "linger-compose__select-label", "选择项目分组");
    nodes.projectChevron = el("span", "linger-compose__select-chevron");
    nodes.projectChevron.setAttribute("aria-hidden", "true");
    nodes.projectTrigger.append(nodes.projectLabel, nodes.projectChevron);
    nodes.projectTrigger.addEventListener("click", function (event) {
      event.preventDefault();
      event.stopPropagation();
      if (nodes.projectMenu.hidden) openProjectMenu();
      else closeProjectMenu();
    });
    nodes.projectMenu = el("div", "linger-compose__menu");
    nodes.projectMenu.hidden = true;
    nodes.projectMenu.setAttribute("role", "listbox");
    nodes.projectMenu.setAttribute("aria-label", "项目分组");
    nodes.projectField.appendChild(nodes.projectTrigger);
    root.appendChild(nodes.projectMenu);

    nodes.transportBlock = el("div", "linger-compose__transport");
    nodes.transportBlock.hidden = true;
    nodes.transports = el("div", "linger-compose__chips");
    nodes.transports.setAttribute("role", "group");
    nodes.transports.setAttribute("aria-label", "ChatGPT 运行通道");
    nodes.transportNote = el("p", "linger-compose__note");
    nodes.transportBlock.append(el("div", "linger-compose__label", "运行通道"), nodes.transports, nodes.transportNote);

    var modelLabel = el("div", "linger-compose__label", "模型");
    nodes.modelHeading = modelLabel;
    nodes.modelField = el("div", "linger-compose__field");
    nodes.modelTrigger = el("button", "linger-compose__select");
    nodes.modelTrigger.type = "button";
    nodes.modelTrigger.setAttribute("data-tauri-no-drag-region", "");
    nodes.modelTrigger.setAttribute("aria-label", "模型");
    nodes.modelTrigger.setAttribute("aria-haspopup", "listbox");
    nodes.modelTrigger.setAttribute("aria-expanded", "false");
    nodes.modelLabel = el("span", "linger-compose__select-label", "正在读取模型…");
    nodes.modelChevron = el("span", "linger-compose__select-chevron");
    nodes.modelChevron.setAttribute("aria-hidden", "true");
    nodes.modelTrigger.append(nodes.modelLabel, nodes.modelChevron);
    nodes.modelTrigger.addEventListener("click", function (event) {
      event.preventDefault();
      event.stopPropagation();
      if (nodes.modelMenu.hidden) openModelMenu();
      else closeModelMenu();
    });
    nodes.modelMenu = el("div", "linger-compose__menu");
    nodes.modelMenu.hidden = true;
    nodes.modelMenu.setAttribute("role", "listbox");
    nodes.modelMenu.setAttribute("aria-label", "模型");
    nodes.modelField.appendChild(nodes.modelTrigger);
    root.appendChild(nodes.modelMenu);
    nodes.catalogRetry = el("button", "linger-compose__add", "重新读取模型");
    nodes.catalogRetry.type = "button";
    nodes.catalogRetry.hidden = true;
    nodes.catalogRetry.addEventListener("click", function () { if (!state.busy) loadModels(openGen); });

    nodes.effortBlock = el("div", "linger-compose__effort");
    nodes.effortBlock.hidden = true;
    nodes.effortLabel = el("div", "linger-compose__label", "推理档位");
    nodes.effortBlock.appendChild(nodes.effortLabel);
    nodes.efforts = el("div", "linger-compose__chips");
    nodes.effortBlock.appendChild(nodes.efforts);

    var modeLabelNode = el("div", "linger-compose__label", "模式");
    nodes.modeHeading = modeLabelNode;
    nodes.modes = el("div", "linger-compose__chips");
    var textHead = el("div", "linger-compose__line");
    var textLabel = el("label", "linger-compose__label", "第一句（可选）");
    textLabel.htmlFor = "linger-compose-text";
    nodes.commandTrigger = el("button", "linger-compose__add", "快捷指令");
    nodes.commandTrigger.type = "button";
    nodes.commandTrigger.setAttribute("data-tauri-no-drag-region", "");
    nodes.commandTrigger.setAttribute("aria-expanded", "false");
    nodes.commandTrigger.setAttribute("aria-controls", "linger-compose-commands");
    nodes.commandTrigger.addEventListener("click", function () {
      if (nodes.commandList.hidden) openCommandList();
      else closeCommandList();
    });
    nodes.commandList = el("div", "linger-compose__menu linger-compose__commands");
    nodes.commandList.id = "linger-compose-commands";
    nodes.commandList.tabIndex = -1;
    nodes.commandList.hidden = true;
    nodes.commandList.setAttribute("role", "group");
    nodes.commandList.setAttribute("aria-label", "快捷指令");
    nodes.commandList.addEventListener("focusout", function (event) {
      if (!nodes.commandList.contains(event.relatedTarget) && event.relatedTarget !== nodes.commandTrigger) closeCommandList();
    });
    nodes.addImage = el("button", "linger-compose__add", "添加图片");
    nodes.addImage.type = "button";
    nodes.addImage.setAttribute("data-tauri-no-drag-region", "");
    nodes.addImage.setAttribute("aria-label", "添加图片");
    nodes.file = document.createElement("input");
    nodes.file.type = "file";
    nodes.file.className = "linger-compose__file";
    nodes.file.multiple = true;
    nodes.file.accept = "image/png,image/jpeg,image/gif,image/webp,image/bmp,image/tiff,.png,.jpg,.jpeg,.gif,.webp,.bmp,.tif,.tiff";
    nodes.file.tabIndex = -1;
    nodes.file.setAttribute("aria-hidden", "true");
    nodes.addImage.addEventListener("click", function (event) {
      event.preventDefault();
      event.stopPropagation();
      if (state.busy) return;
      nodes.file.click();
    });
    nodes.file.addEventListener("change", function () {
      addImageFiles(nodes.file.files);
      nodes.file.value = "";
    });
    var draftTools = el("div", "linger-compose__draft-tools");
    draftTools.append(nodes.commandTrigger, nodes.addImage, nodes.file);
    textHead.append(textLabel, draftTools);
    nodes.text = el("textarea", "linger-compose__text");
    nodes.text.id = "linger-compose-text";
    nodes.text.rows = 3;
    nodes.text.placeholder = "描述要做的事";
    nodes.text.addEventListener("input", syncSend);
    nodes.images = el("div", "linger-compose__shots");
    nodes.images.hidden = true;
    nodes.draft = el("div", "linger-compose__draft");
    nodes.draft.append(nodes.text, nodes.images);
    nodes.hint = el("p", "linger-compose__note", "首次发送时绑定 Antigravity 会话。");
    nodes.hint.hidden = true;
    nodes.status = el("p", "linger-compose__note");
    nodes.status.hidden = true;
    nodes.body.append(
      projectLabel, nodes.projectField, nodes.transportBlock,
      modelLabel, nodes.modelField, nodes.catalogRetry, nodes.effortBlock,
      modeLabelNode, nodes.modes,
      textHead, nodes.commandList, nodes.draft, nodes.hint, nodes.status
    );

    var footer = el("div", "linger-modal__footer");
    nodes.cancel = el("button", "linger-btn-sec", "取消");
    nodes.cancel.type = "button";
    bindDismiss(nodes.cancel);
    nodes.send = el("button", "linger-btn-pri", "创建会话");
    nodes.send.type = "button";
    nodes.send.setAttribute("data-tauri-no-drag-region", "");
    nodes.send.addEventListener("click", function (event) {
      event.preventDefault();
      event.stopPropagation();
      submit();
    });
    footer.append(nodes.cancel, nodes.send);

    modal.append(header, nodes.body, footer);
    root.appendChild(modal);
    modal.addEventListener("paste", onPaste);
    modal.addEventListener("dragover", function (event) {
      event.preventDefault();
      if (state.busy || !nodes.text) return;
      if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
      nodes.text.classList.add("is-drop");
    });
    modal.addEventListener("dragleave", function (event) {
      if (event.relatedTarget && modal.contains(event.relatedTarget)) return;
      if (nodes.text) nodes.text.classList.remove("is-drop");
    });
    root.addEventListener("dragover", function (event) {
      event.preventDefault();
    });
    root.addEventListener("drop", function (event) {
      event.preventDefault();
      if (nodes.text) nodes.text.classList.remove("is-drop");
      if (state.busy || !event.dataTransfer || !modal.contains(event.target)) return;
      addImageFiles(event.dataTransfer.files);
    });
    modal.addEventListener("click", function (event) {
      event.stopPropagation();
    });
    var backdropPressed = false;
    root.addEventListener("pointerdown", function (event) {
      backdropPressed = event.target === root;
    });
    root.addEventListener("click", function (event) {
      var pressed = backdropPressed;
      backdropPressed = false;
      if (!pressed || event.target !== root) return;
      closeDialog();
    });
    document.addEventListener("keydown", function (event) {
      if (!root || root.hidden || event.key !== "Escape") return;
      if (!nodes.commandList.hidden) {
        event.preventDefault();
        closeCommandList(true);
        return;
      }
      if (nodes.projectMenu && !nodes.projectMenu.hidden) {
        event.preventDefault();
        closeProjectMenu();
        return;
      }
      if (nodes.modelMenu && !nodes.modelMenu.hidden) {
        event.preventDefault();
        closeModelMenu();
        return;
      }
      event.preventDefault();
      closeDialog();
    });
    document.addEventListener("pointerdown", function (event) {
      if (!nodes.commandList.contains(event.target) && !nodes.commandTrigger.contains(event.target)) closeCommandList();
      if (nodes.projectMenu && !nodes.projectMenu.hidden) {
        var inProject = (nodes.projectField && nodes.projectField.contains(event.target))
          || nodes.projectMenu.contains(event.target);
        if (!inProject) closeProjectMenu();
      }
      if (nodes.modelMenu && !nodes.modelMenu.hidden) {
        var inModel = (nodes.modelField && nodes.modelField.contains(event.target))
          || nodes.modelMenu.contains(event.target);
        if (!inModel) closeModelMenu();
      }
    });
    nodes.body.addEventListener("scroll", function () {
      closeProjectMenu();
      closeModelMenu();
    });
    document.body.appendChild(root);
  }

  function browseFolder() {
    if (state.busy) return;
    invoke("pick_folder", { title: "选择项目目录", startDir: state.cwd || null }).then(function (picked) {
      if (typeof picked !== "string" || !picked.trim()) return;
      addPath(picked);
      state.cwd = picked.trim();
      renderProjects();
      syncSend();
      refreshBranches();
      if (isCursor()) loadModels(openGen);
    }).catch(function (err) {
      setStatus(String(err && err.message || err), true);
    });
  }

  function knownMode(mode) {
    var modes = modeList();
    for (var i = 0; i < modes.length; i++) {
      if (modes[i].id === mode) return true;
    }
    return false;
  }

  function currentModel() {
    for (var i = 0; i < state.models.length; i++) {
      if (state.models[i].name === state.model) return state.models[i];
    }
    return null;
  }

  function paramsToMap(list) {
    var out = {};
    if (!Array.isArray(list)) return out;
    for (var i = 0; i < list.length; i++) {
      var item = list[i];
      if (item && typeof item.id === "string" && typeof item.value === "string") out[item.id] = item.value;
    }
    return out;
  }

  function snapCursorParams(row, preferMax, want, pinned) {
    var empty = { params: {}, maxMode: preferMax === true };
    var defs = row && Array.isArray(row.params) ? row.params : [];
    if (!defs.length) return empty;
    var wish = Object.assign({}, want || {});
    if (pinned) wish[pinned.id] = pinned.value;
    var pool = row && Array.isArray(row.variants) ? row.variants.slice() : [];
    if (pinned) {
      var kept = pool.filter(function (variant) {
        return (variant.values || []).some(function (item) {
          return item.id === pinned.id && item.value === pinned.value;
        });
      });
      if (kept.length) pool = kept;
    }
    if (!pool.length) {
      var params = {};
      for (var i = 0; i < defs.length; i++) {
        var def = defs[i];
        var values = def.values || [];
        var wanted = wish[def.id];
        var known = values.some(function (item) { return item.value === wanted; });
        params[def.id] = known ? wanted : ((values[0] || {}).value);
      }
      return { params: params, maxMode: preferMax === true };
    }
    var best = null;
    var bestScore = -1;
    var bestRank = -1;
    for (var j = 0; j < pool.length; j++) {
      var variant = pool[j];
      var score = 0;
      var vals = variant.values || [];
      for (var k = 0; k < vals.length; k++) {
        if (wish[vals[k].id] === vals[k].value) score += 1;
      }
      var rank = 0;
      if (typeof preferMax === "boolean" && !!variant.isMax === preferMax) rank += 2;
      if (preferMax === true ? variant.isDefaultMax === true : variant.isDefaultNonMax === true) rank += 1;
      if (score > bestScore || (score === bestScore && rank > bestRank)) {
        best = variant;
        bestScore = score;
        bestRank = rank;
      }
    }
    var snapped = {};
    var bestVals = (best || {}).values || [];
    for (var n = 0; n < bestVals.length; n++) snapped[bestVals[n].id] = bestVals[n].value;
    return { params: snapped, maxMode: !!(best && best.isMax) };
  }

  function applyCursorChoice(preferMax, wantParams) {
    var snapped = snapCursorParams(currentModel(), preferMax, wantParams, null);
    state.params = snapped.params;
    state.maxMode = snapped.maxMode;
  }

  function applyCursorModels(payload) {
    var rows = payload && Array.isArray(payload.models) ? payload.models : [];
    state.clientId = (payload && payload.clientId) || "";
    state.models = rows.map(function (row) {
      return {
        name: row.name || row.id || "",
        label: row.label || row.name || row.id || "",
        efforts: [],
        params: Array.isArray(row.params) ? row.params : [],
        variants: Array.isArray(row.variants) ? row.variants : [],
        supportsMaxMode: !!row.supportsMaxMode
      };
    }).filter(function (row) { return row.name; });
    var remembered = loadLast();
    state.mode = knownMode(choiceTouched ? state.mode : remembered.mode)
      ? (choiceTouched ? state.mode : remembered.mode)
      : defaultMode();
    var wanted = choiceTouched ? state.model : (remembered.model || "");
    // 手选或上次保存的「不指定」要留空。只有从没存过选择时，才用窗口最近一次的模型预填。
    var savedChoice = false;
    try { savedChoice = localStorage.getItem(KEY_CURSOR) != null; } catch (e) { savedChoice = false; }
    if (!choiceTouched && !savedChoice && !wanted && payload && payload.last && payload.last.modelName) {
      wanted = payload.last.modelName;
    }
    if (wanted && !state.models.some(function (row) { return row.name === wanted; })) wanted = "";
    state.model = wanted || "";
    var wantParams = choiceTouched ? state.params : (remembered.params || {});
    var preferMax = choiceTouched ? state.maxMode : remembered.maxMode;
    var last = payload && payload.last;
    if (!choiceTouched && last && last.modelName && last.modelName === state.model) {
      var lastParams = paramsToMap(last.params);
      if (Object.keys(lastParams).length) wantParams = lastParams;
      if (typeof last.maxMode === "boolean") preferMax = last.maxMode;
    }
    if (!state.model) {
      state.params = {};
      state.maxMode = false;
    } else {
      applyCursorChoice(!!preferMax, wantParams);
    }
    state.modelsReady = true;
    renderModes();
    renderModelList();
    renderEfforts();
    syncSend();
    saveCatalogCache();
    var reason = payload && payload.reason;
    if (!state.busy && reason && !state.models.length) setStatus(reason, true);
  }

  function applyModels(payload) {
    if (isCursor()) {
      applyCursorModels(payload);
      return;
    }
    state.modes = isAcpCli() && payload && Array.isArray(payload.modes)
      ? payload.modes.map(function (row) { return { id: row.id, label: row.label || row.name || row.id }; }).filter(function (row) { return row.id; }) : [];
    var rows = payload && Array.isArray(payload.models) ? payload.models : [];
    state.models = rows.map(function (row) {
      return {
        name: row.id || row.name || "",
        label: row.label || row.name || row.id || "",
        efforts: Array.isArray(row.efforts) ? row.efforts : [],
        effortHeading: row.effortHeading,
        params: Array.isArray(row.params) ? row.params : []
      };
    }).filter(function (row) { return row.name; });
    if (choiceTouched && state.model && state.models.some(function (row) { return row.name === state.model; })) {
      snapEffort(state.model, state.effort);
      snapExtraParams(payload);
      state.modelsReady = true;
      renderModes();
      renderModelList();
      renderEfforts();
      syncSend();
      saveCatalogCache();
      return;
    }
    var remembered = loadLast();
    var wantedMode = choiceTouched ? state.mode : remembered.mode;
    state.mode = knownMode(wantedMode) ? wantedMode : knownMode(payload && payload.mode) ? payload.mode : defaultMode();
    var wanted = "";
    for (var j = 0; j < state.models.length; j++) {
      if (state.models[j].name === remembered.model) wanted = remembered.model;
    }
    if (!wanted && payload && state.models.some(function (row) { return row.name === payload.model; })) wanted = payload.model;
    if (!wanted && payload && state.models.some(function (row) { return row.name === payload.defaultModel; })) wanted = payload.defaultModel;
    if (!wanted) wanted = (state.models[0] && state.models[0].name) || "";
    state.model = wanted;
    var rememberedEffort = wanted && wanted === remembered.model
      ? remembered.effort
      : ((payload && payload.effort) || remembered.effort);
    snapEffort(wanted, rememberedEffort);
    snapExtraParams(payload);
    state.modelsReady = true;
    renderModes();
    renderModelList();
    renderEfforts();
    syncSend();
    saveCatalogCache();
  }

  function mergeRecent(list) {
    if (!Array.isArray(list)) return;
    list.forEach(addPath);
    if (!state.cwd && state.paths.length) state.cwd = state.paths[0];
    renderProjects();
    syncSend();
    refreshBranches();
  }

  function toast(msg, kind) {
    if (typeof state.onToast === "function") state.onToast(msg, kind || "success");
  }

  function prefNote(res) {
    return [res && res.modeError, res && res.modelError, res && res.sendError].filter(Boolean).join("；");
  }

  function createdLabel(sent, engine) {
    if (sent === "unknown") return "会话已创建，首句发送结果待核对，不会自动重发";
    if (sent === "queued") return "会话已创建，第一句已排队，空闲后自动发送";
    if (sent === "failed") return "会话已创建，首句已保留在输入框中";
    if (sent === "sent") return "已创建并发送";
    engine = engine || state.engine;
    if (engine === "cursor") return "已创建会话";
    if (engine === "chatgpt") return "已创建 ChatGPT 会话";
    if (engine === "kiro") return "已创建 Kiro 会话";
    if (engine === "kiro-ide") return "已创建 Kiro IDE 会话";
    if (engine === "claude") return "已创建 Claude 会话";
    if (engine === "antigravity") return "已创建 Antigravity 会话";
    return "已创建 Grok 会话";
  }

  function cursorParamPayload() {
    var row = currentModel();
    var defs = row && Array.isArray(row.params) ? row.params : [];
    var out = [];
    for (var i = 0; i < defs.length; i++) {
      var id = defs[i].id;
      if (typeof state.params[id] === "string") out.push({ id: id, value: state.params[id] });
    }
    return out;
  }

  /** 模型对所有客户端可见；模式只显示真实支持的选项。 */
  function syncOwnedChrome() {
    renderTransport();
    if (nodes.modelHeading) nodes.modelHeading.hidden = false;
    if (nodes.modelField) nodes.modelField.hidden = false;
    if (nodes.modeHeading) nodes.modeHeading.hidden = !modeList().length;
    if (nodes.modes) nodes.modes.hidden = !modeList().length;
    if (nodes.addImage) nodes.addImage.hidden = false;
    if (nodes.hint) nodes.hint.hidden = !isAntigravity();
  }

  function loadModels(gen) {
    var token = ++loadToken;
    var current = function () { return token === loadToken && gen === openGen; };
    var chatgpt = isChatgpt();
    var transport = state.transport;
    var cached = chatgpt ? chatgptCatalogs.get(transport) : null;
    if (cached && performance.now() - cached.at >= CHATGPT_CATALOG_MAX_AGE) cached = null;
    state.modelsReady = false;
    state.modelsLoading = !cached;
    if (nodes.catalogRetry) nodes.catalogRetry.hidden = true;
    if (!state.busy) setStatus("");
    renderModelList();
    // The same-account check is local. Show progress only when it turns into a slow read.
    var loadingTimer = cached && setTimeout(function () {
      if (!current()) return;
      state.modelsLoading = true;
      renderModelList();
    }, 150);
    var cmd = isCursor() ? "linger_cursor_compose_models" : "linger_compose_catalog";
    var args = isCursor() ? { workspace: state.cwd || "" } : { engine: state.engine, transport: chatgpt ? transport : undefined };
    if (cached) args.cachedScope = cached.payload.catalogScope;
    invoke(cmd, args).then(function (payload) {
      if (!current()) return;
      if (payload && payload.ok === false) throw new Error(payload.error || "模型清单读取失败");
      if (cached && payload?.unchanged === true && payload.catalogScope === args.cachedScope) {
        // A background read may have finished during the scope check.
        var latest = chatgptCatalogs.get(transport);
        if (latest?.payload.catalogScope === args.cachedScope) cached = latest;
        applyModels(cached.payload);
        refreshChatgptCatalog(transport, cached);
        return;
      }
      if (chatgpt) rememberChatgptCatalog(transport, payload);
      applyModels(payload);
    }).catch(function (error) {
      if (!current()) return;
      if (chatgpt) chatgptCatalogs.delete(transport);
      state.models = [];
      state.model = "";
      state.effort = "";
      state.params = {};
      applyModels(null);
      nodes.catalogRetry.hidden = false;
      setStatus("模型清单读取失败，将沿用客户端默认设置。" + String(error && error.message || error || ""), true);
    }).finally(function () {
      if (loadingTimer) clearTimeout(loadingTimer);
    });
  }

  function finish(res, cwd, sent, gen, pending, callbacks) {
    callbacks = callbacks || state;
    var created = {
      cwd: cwd,
      sessionId: res && (res.sessionId || res.session_id),
      workspace: cwd,
      asked: sent === "sent" || sent === "queued",
      pending: pending || null
    };
    // Transfer unsent content before closing the sheet or activating the chat.
    // A false transport result means the caller must own the queue; it is not
    // an acknowledgement that the backend saved this first message.
    if (pending && typeof callbacks.onCreated !== "function") {
      retainedCreations.set(pending.deliveryId, { res: res, cwd: cwd, pending: pending, engine: callbacks.engine, transport: callbacks.transport });
      if (gen !== openGen) {
        if (typeof callbacks.onToast === "function") callbacks.onToast("已创建的会话首句仍待处理，原提交记录已保留", "warning");
        return;
      }
      state.firstDelivery = { res: res, cwd: cwd, pending: pending };
      state.busy = false;
      syncSend();
      setStatus(pending.deliveryUnknown ? "首句发送结果待核对；核对将沿用原会话与提交记录，不会新建会话。" : (res && res.sendError) || "首句尚未发送，内容仍保留在此处", true);
      return;
    }
    if (typeof callbacks.onCreated === "function") callbacks.onCreated(created);
    if (pending && pending.storageError) {
      res = Object.assign({}, res, { sendError: pending.storageError });
      sent = pending.deliveryUnknown ? "unknown" : "failed";
    }
    retainedCreations.delete(callbacks.deliveryId);
    if (gen === openGen) state.firstDelivery = null;
    if (gen !== openGen) {
      var lateNote = prefNote(res);
      var lateBase = createdLabel(sent, callbacks.engine);
      if (typeof callbacks.onToast === "function") callbacks.onToast(lateNote ? lateBase + "。" + lateNote : lateBase, lateNote || sent === "failed" ? "warning" : "success");
      return;
    }
    state.busy = false;
    setDialogOpen(false);
    var note = prefNote(res);
    var base = createdLabel(sent, callbacks.engine);
    if (typeof callbacks.onToast === "function") callbacks.onToast(note ? base + "。" + note : base, note || sent === "failed" ? "warning" : "success");
  }

  function submit() {
    if (state.busy) return;
    if (!state.cwd) {
      setStatus("先选一个项目分组。", true);
      return;
    }
    if (!state.modelsReady) {
      setStatus("模型还在加载，稍等再创建。", true);
      return;
    }
    if (state.reading) {
      setStatus("图片还在读取，稍等再创建。", true);
      return;
    }
    var retained = state.firstDelivery;
    var text = retained ? retained.pending.text : nodes.text.value.trim();
    var images = retained ? retained.pending.images : state.images.map(function (img) {
      return { name: img.name, mimeType: img.mimeType, data: img.data };
    });
    var deliveryId = retained && retained.pending.deliveryId || "desktop-" + (globalThis.crypto?.randomUUID?.() || Date.now().toString(36) + "-" + Math.random().toString(36).slice(2));
    var cwd = retained ? retained.cwd : state.cwd;
    var gen = openGen;
    var engine = state.engine;
    var cursorRequest = engine === "cursor";
    var callbacks = { onCreated: state.onCreated, onToast: state.onToast, engine: engine, transport: state.transport, deliveryId: deliveryId };
    state.busy = true;
    setStatus("");
    syncSend();
    renderModes();
    renderModelList();
    renderEfforts();
    renderImages();
    var payload = {
      cwd: cwd,
      workspace: cwd
    };
    if (state.mode && knownMode(state.mode)) payload.mode = state.mode;
    if (isAcpCli()) payload.engine = state.engine;
    var createCmd = "linger_create_grok_session";
    if (isAcpCli()) createCmd = "linger_create_acp_session";
    if (isChatgpt()) createCmd = "linger_create_chatgpt_desktop_session";
    if (isChatgpt()) payload.transport = state.transport;
    if (isAntigravity()) createCmd = "linger_create_antigravity_session";
    if (isCursor()) {
      createCmd = "linger_create_cursor_session";
      payload.model = state.model || "";
      if (state.clientId) payload.clientId = state.clientId;
      payload.maxMode = !!state.maxMode;
      payload.modelParams = cursorParamPayload();
      if (text) payload.text = text;
      if (images.length) payload.images = images;
    } else if (state.model) {
      payload.model = state.model;
      payload.effort = state.effort || "";
      if (isChatgpt() || isAcpCli()) payload.modelParams = cursorParamPayload();
    }
    saveLast();
    (retained ? Promise.resolve(retained.res) : invoke(createCmd, payload)).then(function (res) {
      if (retained) { res = Object.assign({}, res); delete res.sendError; }
      var sessionId = res && (res.sessionId || res.session_id);
      if (sessionId && payload.transport === "silent" && (res.transport || res.chatgptTransport) !== "silent") {
        throw new Error("电脑端未确认静默通道，本次没有发送。请更新电脑端后重试。");
      }
      if (!sessionId) {
        if (gen !== openGen) {
          if (typeof callbacks.onToast === "function") callbacks.onToast((res && res.error) || "新建失败", "error");
          return;
        }
        state.busy = false;
        syncSend();
        renderModes();
        renderModelList();
        renderEfforts();
        renderImages();
        setStatus((res && res.error) || "新建失败", true);
        return;
      }
      if (cursorRequest) {
        var cursorSent = res && res.sent;
        if (cursorSent !== "sent" && cursorSent !== "queued" && cursorSent !== "created") {
          cursorSent = text || images.length ? "sent" : "created";
        }
        finish(res, cwd, cursorSent, gen, null, callbacks);
        return;
      }
      if (!text && !images.length) {
        finish(res, cwd, "created", gen, null, callbacks);
        return;
      }
      if (res.modeError || res.modelError) {
        finish(res, cwd, "failed", gen, { text: text, images: images, queued: false, deliveryId: deliveryId }, callbacks);
        return;
      }
      var send = images.length
        ? invoke("submit_reply_payload", { sessionId: sessionId, text: text, images: images, deliveryId: deliveryId })
        : invoke("submit_reply", { sessionId: sessionId, text: text, deliveryId: deliveryId });
      send.then(function (sent) {
        if (sent === false) {
          var unknown = !!(retained && retained.pending.deliveryUnknown);
          finish(res, cwd, unknown ? "unknown" : "queued", gen, { text: text, images: images, queued: !unknown, deliveryId: deliveryId, deliveryUnknown: unknown }, callbacks);
        } else if (sent === true || sent && sent.ok === true) {
          finish(res, cwd, "sent", gen, null, callbacks);
        } else {
          throw new Error(sent && sent.error || "发送未得到确认");
        }
      }).catch(function (err) {
        var unknown = !!(err && err.deliveryUnknown) || String(err && err.message || err || "").indexOf("delivery_unknown") !== -1;
        var failed = Object.assign({}, res, { sendError: String(err && err.message || err || "发送失败") });
        finish(failed, cwd, unknown ? "unknown" : "failed", gen, { text: text, images: images, queued: false, deliveryId: deliveryId, deliveryUnknown: unknown }, callbacks);
      });
    }).catch(function (err) {
      var message = String(err && err.message || err || "新建失败");
      if (gen !== openGen) {
        if (typeof callbacks.onToast === "function") callbacks.onToast(message, "error");
        return;
      }
      state.busy = false;
      syncSend();
      renderModes();
      renderModelList();
      renderEfforts();
      renderImages();
      setStatus(message, true);
    });
  }

  function openCompose(engine, options) {
    options = options || {};
    var recovered = !options.draft && Array.from(retainedCreations.values()).find(function (item) { return item.engine === engine; });
    if (recovered && typeof options.onCreated === "function") {
      options.onCreated({ cwd: recovered.cwd, workspace: recovered.cwd, sessionId: recovered.res.sessionId || recovered.res.session_id, asked: false, pending: recovered.pending });
      retainedCreations.delete(recovered.pending.deliveryId);
      if (typeof options.onToast === "function") options.onToast("已回到先前创建的会话，原首句提交记录已保留", "warning");
      return;
    }
    if (typeof window.__lingerCloseComposerMenus === "function") window.__lingerCloseComposerMenus();
    ensureDom();
    closeCommandList();
    var gen = ++openGen;
    state.engine = ["cursor", "chatgpt", "claude", "kiro", "kiro-ide", "antigravity"].includes(engine) ? engine : "grok";
    state.busy = false;
    state.firstDelivery = null;
    state.reading = 0;
    state.dropDepth = 0;
    state.images = [];
    state.params = {};
    state.maxMode = false;
    state.clientId = "";
    choiceTouched = false;
    state.modelsReady = false;
    state.models = [];
    state.modes = [];
    state.model = "";
    state.effort = "";
    var rememberedOpen = loadLast();
    state.mode = knownMode(rememberedOpen.mode) ? rememberedOpen.mode : defaultMode();
    state.model = rememberedOpen.model || "";
    state.effort = rememberedOpen.effort || "";
    state.transport = isChatgpt() && (options.transport || rememberedOpen.transport) === "silent" ? "silent" : "desktop";
    state.params = rememberedOpen.params || {};
    state.maxMode = !!rememberedOpen.maxMode;
    if (!isChatgpt()) {
      var cachedModels = loadCatalogCache();
      if (cachedModels) applyModels(cachedModels);
    }
    state.paths = [];
    state.branches = {};
    state.getQuickCommands = options.getQuickCommands || null;
    nodes.commandTrigger.hidden = !state.getQuickCommands;
    state.onCreated = options.onCreated || null;
    state.onToast = options.onToast || null;
    state.currentKey = keyOf(options.current || "");
    (Array.isArray(options.paths) ? options.paths : []).forEach(addPath);
    var preferred = String(options.preferred || "").trim();
    if (preferred && !state.paths.some(function (path) { return keyOf(path) === keyOf(preferred); })) {
      addPath(preferred);
    }
    state.cwd = "";
    if (preferred && state.paths.some(function (path) { return keyOf(path) === keyOf(preferred); })) {
      state.paths.forEach(function (path) {
        if (keyOf(path) === keyOf(preferred)) state.cwd = path;
      });
    } else if (state.paths.length) {
      state.cwd = state.paths[0];
    }
    nodes.text.value = options.draft?.text || "";
    if (Array.isArray(options.draft?.images)) {
      state.images = options.draft.images.map(image => imageRecord(image.name, image.mimeType, image.data));
    }
    if (recovered) {
      state.firstDelivery = recovered;
      state.cwd = recovered.cwd;
      addPath(recovered.cwd);
      state.transport = recovered.transport || "desktop";
      state.images = recovered.pending.images.slice();
      nodes.text.value = recovered.pending.text;
    }
    if (nodes.file) nodes.file.value = "";
    nodes.text.classList.remove("is-drop");
    setStatus("");
    renderProjects();
    renderModes();
    renderModelList();
    renderEfforts();
    renderImages();
    syncOwnedChrome();
    syncSend();
    if (recovered) setStatus("原会话首句仍待处理；重试沿用原会话与提交记录。", true);
    setTimeout(function () {
      if (gen !== openGen) return;
      setDialogOpen(true);
      if (nodes.body) nodes.body.scrollTop = 0;
    }, 0);
    loadModels(gen);
    refreshBranches();
    invoke("get_recent_workspaces").then(function (list) {
      if (gen !== openGen) return;
      mergeRecent(list);
    }).catch(function () {});
  }

  window.lingerOpenGrokCompose = function (options) {
    openCompose("grok", options);
  };
  window.lingerOpenCursorCompose = function (options) {
    openCompose("cursor", options);
  };
  window.lingerOpenChatgptCompose = function (options) {
    openCompose("chatgpt", options);
  };
  window.lingerOpenClaudeCompose = function (options) {
    openCompose("claude", options);
  };
  window.lingerOpenKiroCompose = function (options) {
    openCompose("kiro", options);
  };
  window.lingerOpenKiroIdeCompose = function (options) {
    openCompose("kiro-ide", options);
  };
  window.lingerOpenAntigravityCompose = function (options) {
    openCompose("antigravity", options);
  };
})();
