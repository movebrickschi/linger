/* 桌面输入框和新建会话弹框里的缩略图：点开看原图，多张可前后翻。
   摘掉 index.html 里这一行即回到只能看小图。 */
(function () {
  if (window.lingerViewAttachedImages) return;

  var lingerImageView = null;

  function lingerViewAttachedImages(items, index, returnFocus) {
    var list = [];
    var source = items || [];
    for (var i = 0; i < source.length; i++) {
      var item = source[i];
      if (item && item.src) list.push({ src: String(item.src), alt: item.alt || "图片" });
    }
    if (!list.length) return;
    var at = index | 0;
    if (at < 0 || at >= list.length) at = 0;
    if (lingerImageView) lingerImageView.close();

    var root = document.createElement("div");
    root.className = "linger-image-view";
    root.setAttribute("role", "dialog");
    root.setAttribute("aria-modal", "true");
    root.setAttribute("aria-label", "查看图片");
    root.setAttribute("data-tauri-no-drag-region", "");

    var closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "linger-image-view__close";
    closeBtn.setAttribute("aria-label", "关闭");
    closeBtn.textContent = "×";

    var prev = document.createElement("button");
    prev.type = "button";
    prev.className = "linger-image-view__nav linger-image-view__nav--prev";
    prev.setAttribute("aria-label", "上一张");
    prev.textContent = "‹";

    var next = document.createElement("button");
    next.type = "button";
    next.className = "linger-image-view__nav linger-image-view__nav--next";
    next.setAttribute("aria-label", "下一张");
    next.textContent = "›";

    var count = document.createElement("div");
    count.className = "linger-image-view__count";

    var img = document.createElement("img");
    img.className = "linger-image-view__img";
    img.alt = "";
    img.draggable = false;

    function paint(direction) {
      var cur = list[at];
      img.src = cur.src;
      img.alt = cur.alt || "图片";
      var multi = list.length > 1;
      count.hidden = !multi;
      prev.hidden = !multi;
      next.hidden = !multi;
      count.textContent = multi ? (at + 1) + " / " + list.length : "";
      window.lingerInteractions?.view?.(img,at,{direction:direction||1,axis:direction?'x':'y',distance:12});
    }
    function step(delta) {
      var n = list.length;
      at = (at + delta + n) % n;
      paint(delta);
    }
    function close() {
      if (lingerImageView && lingerImageView.root === root) lingerImageView = null;
      if (root.parentNode) root.parentNode.removeChild(root);
      if (returnFocus && returnFocus.focus) {
        try { returnFocus.focus(); } catch (err) {}
      }
    }
    closeBtn.addEventListener("click", function (event) {
      event.preventDefault();
      event.stopPropagation();
      close();
    });
    prev.addEventListener("click", function (event) {
      event.preventDefault();
      event.stopPropagation();
      step(-1);
    });
    next.addEventListener("click", function (event) {
      event.preventDefault();
      event.stopPropagation();
      step(1);
    });
    root.addEventListener("click", function (event) {
      if (event.target === root) close();
    });
    root.append(closeBtn, prev, next, count, img);
    document.body.appendChild(root);
    lingerImageView = { root: root, close: close, step: step, img: img, count: count };
    paint();
    try { closeBtn.focus(); } catch (err2) {}
  }

  function lingerThumbStrip(thumb) {
    if (!thumb || !thumb.parentNode || !thumb.parentNode.querySelectorAll) return null;
    var shot = thumb.classList && thumb.classList.contains("linger-compose__shot");
    return {
      nodes: thumb.parentNode.querySelectorAll(shot ? ".linger-compose__shot" : ".linger-ui-composer__thumb"),
      shot: shot
    };
  }

  function lingerOpenAttachedFromThumb(thumb) {
    var strip = lingerThumbStrip(thumb);
    if (!strip) return;
    var items = [];
    var at = 0;
    for (var i = 0; i < strip.nodes.length; i++) {
      var pic = strip.nodes[i].querySelector && strip.nodes[i].querySelector("img");
      var src = pic && (pic.getAttribute("src") || pic.src);
      if (!src) continue;
      if (strip.nodes[i] === thumb) at = items.length;
      items.push({ src: src, alt: (pic && (pic.alt || pic.getAttribute("alt"))) || "图片" });
    }
    if (!items.length) return;
    lingerViewAttachedImages(items, at, thumb);
  }

  function lingerMarkViewThumb(node) {
    if (!node || node.nodeType !== 1 || node.getAttribute("data-linger-view")) return;
    var shot = node.classList && node.classList.contains("linger-compose__shot");
    var thumb = node.classList && node.classList.contains("linger-ui-composer__thumb");
    if (!shot && !thumb) return;
    node.setAttribute("data-linger-view", "1");
    if (!node.getAttribute("role")) node.setAttribute("role", "button");
    if (node.tabIndex < 0) node.tabIndex = 0;
    if (thumb && !node.getAttribute("title")) node.setAttribute("title", "查看图片");
    if (shot && !node.getAttribute("aria-label")) {
      node.setAttribute("aria-label", "查看" + (node.getAttribute("title") || "图片"));
    }
  }

  function lingerMarkFromEvent(event) {
    var node = event.target;
    if (!node || !node.closest) return;
    var thumb = node.closest(".linger-ui-composer__thumb, .linger-compose__shot");
    if (thumb) lingerMarkViewThumb(thumb);
  }

  document.addEventListener("mouseover", lingerMarkFromEvent, true);
  document.addEventListener("focusin", lingerMarkFromEvent, true);
  document.addEventListener("click", function (event) {
    var node = event.target;
    if (!node || !node.closest) return;
    if (node.closest(".linger-image-view")) return;
    if (node.closest(".linger-ui-composer__thumb-x, .linger-compose__shot-x")) return;
    var thumb = node.closest(".linger-ui-composer__thumb, .linger-compose__shot");
    if (!thumb) return;
    event.preventDefault();
    event.stopPropagation();
    lingerOpenAttachedFromThumb(thumb);
  }, true);
  document.addEventListener("keydown", function (event) {
    if (lingerImageView) {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopImmediatePropagation();
        lingerImageView.close();
      } else if (event.key === "ArrowLeft") {
        event.preventDefault();
        event.stopImmediatePropagation();
        lingerImageView.step(-1);
      } else if (event.key === "ArrowRight") {
        event.preventDefault();
        event.stopImmediatePropagation();
        lingerImageView.step(1);
      }
      return;
    }
    if (event.key !== "Enter" && event.key !== " ") return;
    var node = event.target;
    if (!node || !node.closest) return;
    if (node.closest(".linger-ui-composer__thumb-x, .linger-compose__shot-x")) return;
    var thumb = node.closest(".linger-ui-composer__thumb, .linger-compose__shot");
    if (!thumb) return;
    event.preventDefault();
    lingerOpenAttachedFromThumb(thumb);
  }, true);

  window.lingerViewAttachedImages = lingerViewAttachedImages;
  window.lingerOpenAttachedFromThumb = lingerOpenAttachedFromThumb;
})();
