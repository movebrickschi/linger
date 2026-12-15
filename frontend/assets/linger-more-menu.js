/**
 * 侧栏「更多」下拉：按客户端摊开哪些项。
 *
 * 新增客户端在 CAPS 里加一行。未知能力 id 默认 true（通用项）。
 * 批量会话 / 清 Cursor 对话库只属于 Cursor。
 * 中断进行中：各客户端走自己的停止适配；Grok Bot 空闲在线不算进行中。
 * 批量管理 / 清空所有 / 清理离线各端都有，调用方必须只动当前客户端的会话。
 */
export const LINGER_MORE_MENU_CAPS = {
  cursor: {
    batchCreate: true,
    batchManage: true,
    stopBusy: true,
    clearAll: true,
    clearOffline: true,
    cursorCleanup: true
  },
  grok: {
    batchCreate: false,
    batchManage: true,
    stopBusy: true,
    clearAll: true,
    clearOffline: true,
    cursorCleanup: false
  },
  "grok-bot": {
    batchCreate: false,
    batchManage: true,
    stopBusy: true,
    clearAll: true,
    clearOffline: true,
    cursorCleanup: false
  },
  chatgpt: {
    batchCreate: false,
    batchManage: true,
    stopBusy: true,
    clearAll: true,
    clearOffline: true,
    cursorCleanup: false
  },
  claude: {
    batchCreate: false,
    batchManage: true,
    stopBusy: true,
    clearAll: true,
    clearOffline: true,
    cursorCleanup: false
  },
  kiro: {
    batchCreate: false,
    batchManage: true,
    stopBusy: true,
    clearAll: true,
    clearOffline: true,
    cursorCleanup: false
  },
  antigravity: {
    batchCreate: false,
    batchManage: true,
    stopBusy: true,
    clearAll: true,
    clearOffline: true,
    cursorCleanup: false
  }
};

export function lingerNormalizeMoreMenuEngine(engine) {
  if (engine === "grok" || engine === "grok-bot" || engine === "chatgpt" || engine === "claude" || engine === "kiro" || engine === "antigravity") return engine;
  return "cursor";
}

export function lingerMoreMenuOn(engine, id) {
  let caps = LINGER_MORE_MENU_CAPS[lingerNormalizeMoreMenuEngine(engine)];
  if (!caps) return true;
  if (!Object.prototype.hasOwnProperty.call(caps, id)) return true;
  return !!caps[id];
}

export function lingerClientEngineLabel(engine) {
  let mode = lingerNormalizeMoreMenuEngine(engine);
  if (mode === "grok") return "Grok";
  if (mode === "grok-bot") return "Grok Bot";
  if (mode === "chatgpt") return "ChatGPT";
  if (mode === "claude") return "Claude";
  if (mode === "kiro") return "Kiro CLI";
  if (mode === "antigravity") return "Antigravity";
  return "Cursor";
}
