/**
 * 用户头像那几个纯函数，`SettingsModal`（选择 / 保存）与 `AppShell`（对话气泡）共用。
 *
 * 为什么单独一个模块：两个 chunk 唯一共同的可编辑依赖是 `tauriBridge`，那是命令与事件的壳，
 * 头像是纯 UI 逻辑，塞进去只会让人找不到。`BaseTooltip` 里原版那个归一化函数还在混淆态，
 * 且会把 `data:` URI 拼成 `/avatars/data:image/…`，不能再用。
 *
 * 值的形状（都存在 `settings.avatar` 这一个字符串里）：
 *   ""                             → 从没选过，用默认
 *   "/avatars/linger-07.svg"       → 内置头像（`tools/gen-avatars.cjs` 生成的卡通人物，随包发）
 *   "data:image/webp;base64,…"     → 用户上传的本机图片，已缩到 128px
 *   "/avatars/avatar_29.jpeg"      → 原版遗留：那 76 张是 Linger 服务端的资源，这个包里没有，
 *                                     老 settings.json 里存着它只会裂图 → 当默认处理
 *   "http(s)://…"                  → 聊天室远端头像，原样用；加载不出来靠 onError 兜底
 */
var lingerAvatarDefault = "/avatars/linger-01.svg";
var lingerBuiltinAvatarCount = 24;
/** 缩略边长。气泡 28px、预览 48px、选择框 52px，128 在 2× 屏上都够用，入库十几 KB 以内。 */
var lingerAvatarSide = 128;
/** 原文件上限只是防止一张几十 MB 的图把 webview 读爆，与最终入库大小无关。 */
var lingerAvatarMaxBytes = 8 * 1024 * 1024;
var lingerLegacyAvatarRe = /^\/avatars\/avatar_\d+\.jpe?g$/i;

function lingerBuiltinAvatarPath(index) {
  return "/avatars/linger-" + String(index).padStart(2, "0") + ".svg";
}

function lingerResolveAvatar(value) {
  let s = typeof value === "string" ? value.trim() : "";
  if (!s || lingerLegacyAvatarRe.test(s)) return lingerAvatarDefault;
  return s;
}

function lingerAvatarIsCustom(value) {
  return typeof value === "string" && /^data:image\//i.test(value.trim());
}

/**
 * `<img @error>`：换成默认头像。只在当前不是默认时换——默认那张本身加载失败
 * （包被人删了文件）时再换一次只会再触发一次 error，没有意义。
 */
function lingerAvatarOnError(event) {
  let img = event && event.target;
  if (!img || typeof img.getAttribute !== "function") return;
  if (img.getAttribute("src") === lingerAvatarDefault) return;
  img.setAttribute("src", lingerAvatarDefault);
}

/**
 * 把用户选的图片文件变成可以直接入库的 data URI：居中裁成正方形、缩到 `lingerAvatarSide`，
 * 优先 WebP（有 alpha、体积小），编码器不认 WebP 就退 PNG。GIF 只取第一帧。
 *
 * 解码优先走 `createImageBitmap`（按 EXIF 方向摆正，手机竖拍不会横着），老内核不认
 * 那个选项时退 `<img>`——Chromium 对 `<img>` 默认也按 EXIF 摆正。
 */
async function lingerAvatarFromFile(file) {
  if (!file) throw new Error("没有选中文件");
  if (file.size > lingerAvatarMaxBytes) throw new Error("图片超过 8MB");
  let source = await lingerAvatarDecode(file);
  try {
    let sw = source.naturalWidth || source.width;
    let sh = source.naturalHeight || source.height;
    if (!sw || !sh) throw new Error("图片没有尺寸");
    let side = Math.min(sw, sh);
    let canvas = document.createElement("canvas");
    canvas.width = lingerAvatarSide;
    canvas.height = lingerAvatarSide;
    let ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("拿不到 canvas 上下文");
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(source, (sw - side) / 2, (sh - side) / 2, side, side, 0, 0, lingerAvatarSide, lingerAvatarSide);
    let out = canvas.toDataURL("image/webp", 0.9);
    if (!/^data:image\/webp/i.test(out)) out = canvas.toDataURL("image/png");
    return out;
  } finally {
    if (typeof source.close === "function") source.close();
  }
}

function lingerAvatarDecode(file) {
  if (typeof createImageBitmap === "function") {
    return createImageBitmap(file, { imageOrientation: "from-image" }).catch(() => lingerAvatarDecodeViaImg(file));
  }
  return lingerAvatarDecodeViaImg(file);
}

function lingerAvatarDecodeViaImg(file) {
  return new Promise((resolve, reject) => {
    let url = URL.createObjectURL(file);
    let img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("图片解码失败"));
    };
    img.src = url;
  });
}

export {
  lingerAvatarDefault,
  lingerBuiltinAvatarCount,
  lingerBuiltinAvatarPath,
  lingerResolveAvatar,
  lingerAvatarIsCustom,
  lingerAvatarOnError,
  lingerAvatarFromFile,
};
