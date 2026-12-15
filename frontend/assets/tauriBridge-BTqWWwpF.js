import { c as _0x166b33, f as _0x2d1039 } from "./vendor-6gxvPASS.js";
import { createDesktopStateSync } from "./desktop-state-sync.js";
const lingerDesktopStateSync = createDesktopStateSync({ invoke: _0x2d1039 });
async function n() {
  return lingerDesktopStateSync.fetchState();
}
async function r() {
  return _0x2d1039("get_local_settings");
}
async function i() {
  return _0x2d1039("get_launch_color_theme");
}
async function a() {
  return _0x2d1039("get_access_identity_preview");
}
async function o() {
  return _0x2d1039("refresh_workspace");
}
async function s(_0x48f38d) {
  return _0x2d1039("set_active_session", {
    id: _0x48f38d
  });
}
async function c(_0x729a2b, _0x1bf379) {
  return _0x2d1039("rename_session", {
    id: _0x729a2b,
    title: _0x1bf379
  });
}
async function ee(_0x56e70d) {
  return _0x2d1039("clear_messages", {
    id: _0x56e70d
  });
}
async function te(_0x4043b0, _0x98034) {
  return _0x2d1039("delete_message", {
    sessionId: _0x4043b0,
    messageId: _0x98034
  });
}
async function ne(_0x465c26) {
  return _0x2d1039("delete_session", {
    id: _0x465c26
  });
}
async function l() {
  return _0x2d1039("clear_all_sessions");
}
async function u() {
  return _0x2d1039("cursor_list_agent_chat_workspaces");
}
async function d(_0x3b7bde) {
  return _0x2d1039("cursor_list_inactive_agent_chat_workspaces", {
    protectedComposerIds: _0x3b7bde
  });
}
async function f(_0x395a4d) {
  return _0x2d1039("cursor_clear_agent_chat_workspaces", {
    workspaceIds: _0x395a4d
  });
}
async function p(_0x284882, _0x5074ed) {
  return _0x2d1039("cursor_clear_inactive_agent_chat_workspaces", {
    workspaceIds: _0x284882,
    protectedComposerIds: _0x5074ed
  });
}
async function m(_0x44b65b, _0x2d1093, _0x5a133c, _0x4eabbc) {
  return _0x2d1039("cursor_export_agent_transcript", {
    sessionId: _0x44b65b,
    destDir: _0x2d1093,
    fileName: _0x5a133c,
    lingerMessages: _0x4eabbc
  });
}
async function h(_0x5ecf79) {
  return _0x2d1039("toggle_pin_session", {
    id: _0x5ecf79
  });
}
async function g(_0x25345e) {
  return _0x2d1039("reorder_sessions", {
    ids: _0x25345e
  });
}
function lingerBridgeDeliveryId() {
  return "desktop-" + (globalThis.crypto?.randomUUID?.() || Date.now().toString(36) + "-" + Math.random().toString(36).slice(2));
}
async function lingerInvokeSubmitReply(command, payload) {
  const result = await _0x2d1039(command, payload);
  if (result?.deliveryCancelled === true) {
    const error = new Error(result.error || "原消息已在发送前取消，请重新发送");
    error.deliveryCancelled = true;
    throw error;
  }
  return result;
}
async function _(_0x2b3bff, _0x188f73, deliveryId, expectedRecycleVersion, expectedLifecycleRevision) {
  return lingerInvokeSubmitReply("submit_reply", {
    sessionId: _0x2b3bff,
    text: _0x188f73,
    deliveryId: deliveryId || lingerBridgeDeliveryId(), expectedRecycleVersion, expectedLifecycleRevision
  });
}
async function v(_0x113b3d, _0x505771, _0x3b667f, deliveryId, expectedRecycleVersion, afterUserMessageId, expectedLifecycleRevision) {
  return lingerInvokeSubmitReply("submit_reply_payload", {
    sessionId: _0x113b3d,
    text: _0x505771,
    images: _0x3b667f,
    deliveryId: deliveryId || lingerBridgeDeliveryId(), expectedRecycleVersion, expectedLifecycleRevision,
    ...(afterUserMessageId ? { afterUserMessageId } : {})
  });
}
async function y(_0x52240f, _0x4a7479, _0x1d2379) {
  return _0x2d1039("append_message", {
    sessionId: _0x52240f,
    role: _0x4a7479,
    body: _0x1d2379
  });
}
async function lingerStopSession(_0x56e780, antigravityStopTarget) {
  return _0x2d1039("stop_session", {
    sessionId: _0x56e780, antigravityStopTarget
  });
}
async function lingerSetComposerMode(_0xsessionId, _0xmode) {
  return _0x2d1039("linger_set_composer_mode", {
    sessionId: _0xsessionId,
    mode: _0xmode
  });
}
async function lingerSetComposerModel(_0xsessionId, _0xmodel, _0xmaxMode, _0xmodelParams) {
  return _0x2d1039("linger_set_composer_model", {
    sessionId: _0xsessionId,
    model: _0xmodel || "",
    maxMode: !!_0xmaxMode,
    modelParams: Array.isArray(_0xmodelParams) ? _0xmodelParams : []
  });
}
async function lingerGetSessionModel(_0xsessionId) {
  return _0x2d1039("linger_get_session_model", {
    sessionId: _0xsessionId || ""
  });
}
async function lingerSetSessionModel(_0xsessionId, _0xmodel, _0xeffort, _0xmaxMode, _0xmodelParams, deferApply = false) {
  return _0x2d1039("linger_set_session_model", {
    sessionId: _0xsessionId || "",
    model: _0xmodel || "",
    effort: _0xeffort || "",
    maxMode: !!_0xmaxMode,
    modelParams: Array.isArray(_0xmodelParams) ? _0xmodelParams : [],
    deferApply: !!deferApply
  });
}
async function lingerResolveComposerDecision(_0xpayload) {
  return _0x2d1039("linger_resolve_composer_decision", _0xpayload);
}
async function lingerStopSessions(_0xids, antigravityStopTargets) {
  return _0x2d1039("stop_sessions", {
    sessionIds: Array.isArray(_0xids) ? _0xids : [], antigravityStopTargets
  });
}
async function b(_0x56e780, _0x31491a) {
  return _0x2d1039("cancel_wait", {
    sessionId: _0x56e780,
    requestId: _0x31491a
  });
}
async function x(_0x3aff95) {
  return _0x2d1039("clear_session_waits", {
    sessionId: _0x3aff95
  });
}
async function S(_0x4d13b7) {
  return _0x2d1039("clear_session_waits_local_only", {
    sessionId: _0x4d13b7
  });
}
async function C(_0x5adfb1) {
  return _0x2d1039("update_settings", {
    settings: _0x5adfb1
  });
}
async function w(_0x7506bb) {
  return _0x2d1039("list_cursor_skills", {
    cwd: _0x7506bb
  });
}
async function T() {
  return _0x2d1039("cursor_ensure_local_paths");
}
async function E(_0x2d9588, _0x11b1c5) {
  return _0x2d1039("update_session_payload", {
    sessionId: _0x2d9588,
    payload: _0x11b1c5
  });
}
async function D(_0x169822) {
  return _0x2d1039("restore_session", {
    id: _0x169822
  });
}
async function O() {
  return _0x2d1039("list_deleted_sessions");
}
async function k() {
  return _0x2d1039("clear_deleted_sessions");
}
async function A() {
  return _0x2d1039("has_legacy_session_json_files");
}
async function j() {
  return _0x2d1039("remove_legacy_session_json_files");
}
async function M() {
  return await _0x2d1039("write_rules");
}
async function lingerResolveExclusiveWait() {
  return await _0x2d1039("resolve_exclusive_wait", {
    confirm: true
  });
}
async function N() {
  return await _0x2d1039("install_mcp");
}
async function P() {
  return await _0x2d1039("check_mcp_installed");
}
async function F() {
  return await _0x2d1039("check_mcp_session_patch_installed");
}
async function I() {
  return _0x2d1039("diagnose_mcp_bridge");
}
async function L() {
  return _0x2d1039("diagnose_and_retry_mcp_bridge");
}
async function R() {
  return _0x2d1039("uninstall_mcp_components");
}
async function z(_0x2dbc50, _0x256068, _0x582474) {
  return _0x2d1039("update_queued_wait", {
    sessionId: _0x2dbc50,
    requestId: _0x256068,
    newMsg: _0x582474
  });
}
function B(_0x2c2153) {
  return lingerDesktopStateSync.subscribe(_0x2c2153, receive =>
    _0x166b33("linger:state", event => receive(event.payload)));
}
async function V() {
  return _0x2d1039("get_activation_status");
}
async function H(_0x16cb8b) {
  return _0x2d1039("activation_redeem_invite_code", {
    inviteCode: _0x16cb8b
  });
}
async function U() {
  return _0x2d1039("recover_activation");
}
async function W() {
  return _0x2d1039("open_authorized_main_window");
}
async function G() {
  return _0x2d1039("revoke_local_activation_and_show_access");
}
async function K() {
  return _0x2d1039("linger_get_encoding_status");
}
async function q() {
  return _0x2d1039("linger_open_windows_region_settings");
}
async function J() {
  return _0x2d1039("get_access_auth_secret");
}
async function Y(_0x21b786, _0x233f5b) {
  let _0x572e51 = _0x233f5b?.trim() ?? "";
  if (_0x572e51) {
    await _0x2d1039("set_access_identity", {
      authSecret: _0x21b786,
      machineId: _0x572e51
    });
    return;
  }
  await _0x2d1039("set_access_auth_secret", {
    authSecret: _0x21b786
  });
}
async function X(_0x527a14, _0x3926d9) {
  await Y(_0x527a14, _0x3926d9);
  return {
    eligible: !0,
    totalSeconds: 0,
    remainingSeconds: 0,
    minRequiredSeconds: 0
  };
}
var Z = "选择 Cursor 用户数据目录（含 globalStorage 的父目录，即 User 目录）";
var re = "选择要保存导出文件的文件夹";
var ie = "选择保存上下文快照的文件夹";
var ae = "选择「转移恢复」中上下文快照的固定保存目录";
async function oe(_0x3c5ef5) {
  let _0x1a6047 = _0x3c5ef5?.title?.trim();
  let _0x4901f0 = _0x3c5ef5?.startDir;
  return _0x2d1039("pick_folder", {
    title: _0x1a6047 && _0x1a6047.length > 0 ? _0x1a6047 : null,
    startDir: _0x4901f0 == null || _0x4901f0 === "" ? null : _0x4901f0
  });
}
async function se() {
  return _0x2d1039("get_download_dir");
}
var ce = "选择要保存快捷指令导出文件的文件夹";
var le = "选择要导入的快捷指令 JSON 文件";
async function ue(_0x4bb51a) {
  let _0x1a6901 = _0x4bb51a?.title?.trim();
  let _0x34517b = _0x4bb51a?.startDir;
  return _0x2d1039("pick_file", {
    title: _0x1a6901 && _0x1a6901.length > 0 ? _0x1a6901 : null,
    startDir: _0x34517b == null || _0x34517b === "" ? null : _0x34517b
  });
}
/**
 * 给「回复提示音」挑一个 WAV：只列 `*.wav`、默认开在 `C:\Windows\Media`。
 * 契约同 `pick_file`：路径字符串，取消是 `null`。
 */
async function lingerPickReplySoundFile() {
  return _0x2d1039("pick_reply_sound_file");
}
/**
 * 试听。`path` 空 = 内置提示音。放完才 resolve；读不到 / 不是 WAV / 系统拒播时 reject，
 * reason 是给人看的中文，状态行直接显示。
 */
async function lingerPlayReplySound(_0xpath) {
  return _0x2d1039("play_reply_sound", {
    path: typeof _0xpath == "string" ? _0xpath : ""
  });
}
async function de(_0x17eaa9, _0x5cb940) {
  return _0x2d1039("write_file_content", {
    path: _0x17eaa9,
    content: _0x5cb940
  });
}
async function fe(_0x4757e9) {
  return _0x2d1039("read_file_content", {
    path: _0x4757e9
  });
}
async function pe() {
  return _0x2d1039("linger_hook_get_status");
}
async function me() {
  await T();
  return _0x2d1039("linger_hook_patch");
}
async function he() {
  return _0x2d1039("linger_hook_unpatch");
}
async function ge() {
  await T();
  return _0x2d1039("linger_hook_restart_cursor");
}
async function _e() {
  return _0x2d1039("auto_chat_hook_status");
}
async function ve(_0x45b6e0) {
  await T();
  return _0x2d1039("auto_chat_hook_patch", {
    port: _0x45b6e0
  });
}
async function ye() {
  return _0x2d1039("auto_chat_hook_unpatch");
}
async function be() {
  await T();
  return _0x2d1039("auto_chat_restart_cursor");
}
// 末位 extra 收后来加的可选字段（submit / sessionMode / modeId / modeConfig …）。
// 不传就是空对象，载荷与加它之前逐字相同，后端那边缺字段也各有默认。
async function lingerCreateGroupSession(payload) {
  return _0x2d1039("linger_create_group_session", payload || {});
}
async function lingerCreateGrokSession(payload) {
  return _0x2d1039("linger_create_grok_session", payload || {});
}
async function lingerCreateAcpSession(payload) {
  return _0x2d1039("linger_create_acp_session", payload || {});
}
async function lingerCreateChatgptDesktopSession(payload) {
  return _0x2d1039("linger_create_chatgpt_desktop_session", payload || {});
}
async function lingerCreateAntigravitySession(payload) {
  return _0x2d1039("linger_create_antigravity_session", payload || {});
}
async function lingerListAntigravitySummaries() {
  return _0x2d1039("linger_list_antigravity_summaries");
}
async function lingerSyncAntigravitySessions() {
  return _0x2d1039("linger_sync_antigravity_sessions");
}
async function lingerGetAntigravityStatus() {
  return _0x2d1039("linger_get_antigravity_status");
}
async function lingerEnsureGrokSession(payload) {
  return _0x2d1039("linger_ensure_grok_session", payload || {});
}
async function lingerGetGrokBotStatus() {
  return _0x2d1039("linger_get_grok_bot_status");
}
async function lingerListGrokBotAgents() {
  return _0x2d1039("linger_list_grok_bot_agents");
}
async function lingerFocusGrokBotAgent(agentId) {
  return _0x2d1039("linger_focus_grok_bot_agent", {
    agentId
  });
}
async function lingerCreateGrokBotSession(payload) {
  return _0x2d1039("linger_create_grok_bot_session", payload || {});
}
async function lingerDeleteGrokBotAgentGroup(payload) {
  return _0x2d1039("linger_delete_grok_bot_agent_group", payload || {});
}
async function lingerListSessionWorkspaces() {
  return _0x2d1039("linger_list_session_workspaces");
}
async function xe(_0x5ba048, _0x57beae, _0x37386e, _0x33800d, _0x1d6a40 = !1, _0xb6fde6, extra) {
  return _0x2d1039("auto_chat_start", {
    count: _0x5ba048,
    onlyNumber: _0x57beae,
    selectedClientIds: _0x37386e,
    port: _0x33800d,
    forceNew: _0x1d6a40,
    commandTemplate: _0xb6fde6,
    ...(extra || {})
  });
}
async function Se(_0x23780b, _0x3236cb, _0x102b4a, _0x136062, _0x2e9f77 = !1, _0x21658f, extra) {
  return _0x2d1039("auto_chat_start_retry", {
    count: _0x23780b,
    onlyNumber: _0x3236cb,
    selectedClientIds: _0x102b4a,
    port: _0x136062,
    forceNew: _0x2e9f77,
    commandTemplate: _0x21658f,
    ...(extra || {})
  });
}
/** 模板预览：与实发同构的载荷，后端用同一套 render 算前几条。 */
async function lingerPreviewBatch(_0xp) {
  return _0x2d1039("auto_chat_preview_batch", _0xp || {});
}
/** 玩法模式注册表：下拉项与每模式的配置表单描述。 */
async function lingerListModes() {
  return _0x2d1039("list_modes", {});
}
/**
 * 面板要的全部配置：`{ modes, appModes, productModes }`。
 *
 * 一条命令还三样，不是各拉一半——`modes` 里的 `fields` 是退款设置块标签与占位符的
 * 唯一来源，`appModes` 是标题栏与块清单，`productModes` 是产品归类。
 * 各自到达的话会出现「块摊开了但里头标签是空的」。
 */
async function lingerListPanelConfig() {
  return _0x2d1039("list_panel_config", {});
}
/**
 * 模型下拉的数据源。后端转问一个在线的 Cursor 窗口，拿的是它自己的模型选择器那一份。
 *
 * 回 `{ models, clientId, reason }`：没窗口在线 / 补丁太旧都会给空清单加一句 reason，
 * 不抛错——面板得能画出来，哪怕只剩「不指定」一项。
 */
async function lingerListCursorModels() {
  return _0x2d1039("linger_list_models", {});
}
/**
 * 手机同步状态：settings 里的期望值（enabled/portSetting）+ 服务实际运行态
 * （running/boundPort/clientCount）+ 配对页地址（pairUrl，桌面 loopback 打开）。
 * 设置抽屉「手机同步」块用。
 */
async function lingerMobileSyncStatus() {
  return _0x2d1039("mobile_sync_status", {});
}
/**
 * 在 Linger 自己的窗口里打开配对页（不经系统浏览器：默认浏览器若是常驻的 Chrome，
 * 新标签会开在背后的窗口里、不抢前台，看起来就像「点了没反应」）。
 * 服务没在跑时后端拒绝并给出中文原因。
 */
async function lingerMobileOpenPair() {
  return _0x2d1039("mobile_sync_open_pair", {});
}
/** 用系统浏览器打开链接（走后端 open_external 的协议白名单）。 */
async function lingerOpenExternal(_0x5b2c1) {
  return _0x2d1039("open_external", {
    'url': _0x5b2c1
  });
}
/**
 * 对话退款链。
 *
 * 每个写操作都回一份完整快照，前端不用自己拼状态——快照里**只有掩码，没有原文**：
 * 后端从不把凭证或卡密的完整值发回来，界面也不需要它。
 */
async function lingerRefundGetState() {
  return _0x2d1039("refund_get_state", {});
}
async function lingerRefundUpdateConfig(_0xp) {
  return _0x2d1039("refund_update_config", _0xp || {});
}
async function lingerRefundSetToken(_0xtoken) {
  return _0x2d1039("refund_set_token", {
    token: _0xtoken
  });
}
async function lingerRefundSetCard(_0xcode) {
  return _0x2d1039("refund_set_card", {
    code: _0xcode
  });
}
async function lingerRefundCheckToken(_0xlocalOnly) {
  return _0x2d1039("refund_check_token", {
    localOnly: _0xlocalOnly === !0
  });
}
/** 立即请求一次。后端起独立线程跑，这里立刻返回，结果走 `refund:state` 事件。 */
async function lingerRefundRunNow() {
  return _0x2d1039("refund_run_now", {});
}
async function lingerRefundCancel() {
  return _0x2d1039("refund_cancel", {});
}
/**
 * 退款之后的用量核对。
 *
 * 只有读与取消两个入口——整条链由后端在批次全部停靠时自己起，前端不发起。
 * 结果走 `screen:state` 事件。
 */
async function lingerScreenGetState() {
  return _0x2d1039("screen_get_state", {});
}
async function lingerScreenCancel() {
  return _0x2d1039("screen_cancel", {});
}
async function lingerRefundClearLog() {
  return _0x2d1039("refund_clear_log", {});
}
/** 地址跟着一起发：这句话是在「开启」之前给的，用户可能刚改了地址还没提交。 */
async function lingerRefundDisclosure(_0xserviceUrl) {
  return _0x2d1039("refund_disclosure", {
    serviceUrl: _0xserviceUrl
  });
}
/**
 * 过程镜像：订阅一个 composer，实时拿它的思考与工具调用。
 *
 * **展开才订阅、收起就退订**——后端不订阅一次查询都不发。
 *
 * `feed` 是订阅来源（chat / panel），后端拼上窗口 label 当订阅者身份：
 * 聊天视图与批量面板订同一个 composer 时互不踢掉，最后一个退订才拆 watch。
 */
async function lingerMirrorSubscribe(_0xcomposerId, _0xfeed) {
  return _0x2d1039("mirror_subscribe", {
    composerId: _0xcomposerId,
    feed: _0xfeed || "panel"
  });
}
async function lingerMirrorUnsubscribe(_0xcomposerId, _0xfeed) {
  return _0x2d1039("mirror_unsubscribe", {
    composerId: _0xcomposerId,
    feed: _0xfeed || "panel"
  });
}
async function lingerMirrorGet(_0xcomposerId) {
  return _0x2d1039("mirror_get", {
    composerId: _0xcomposerId
  });
}
/**
 * 单步的展开体（逐行差异 / 完整输出 / 完整思考）。用户点开那一步才调，
 * 后端按单气泡直取，不订阅、不进快照。
 */
async function lingerMirrorStepBody(_0xcomposerId, _0xbubbleId) {
  return _0x2d1039("mirror_step_body", {
    composerId: _0xcomposerId,
    bubbleId: _0xbubbleId
  });
}
function lingerOnMirrorSteps(_0xcb) {
  return _0x166b33("mirror:steps", _0x4d5e6f => {
    _0xcb(_0x4d5e6f.payload);
  });
}
/**
 * 「一条 agent 回复刚到」。载荷 `{ sessionId, title, workspace, body, ts }`。
 *
 * 后端在 `waitRequest` 那一帧发（`bridge/mod.rs`），且**只在这条等待被接受之后**发：
 * 跨项目投递会在落盘那一步就提前 return，前端根本收不到——那正是想要的，
 * 那条等待用户压根看不到，弹卡片只会让人去找一个不存在的会话。
 */
function lingerOnSessionReply(_0xcb) {
  return _0x166b33("linger:reply", _0x1f2e3d => {
    _0xcb(_0x1f2e3d.payload);
  });
}
/** 回复弹框点进来。载荷 `{ sessionId, lastMessage }`，比整库状态帧小，到了就能切。 */
function lingerOnOpenSession(_0xcb) {
  return _0x166b33("linger:open-session", _0x1f2e3d => {
    _0xcb(_0x1f2e3d.payload);
  });
}
/** 把主窗口叫到前面。走 Rust 是因为前端没有 `core:window:allow-set-focus` 权限。 */
async function lingerFocusMainWindow() {
  return _0x2d1039("linger_focus_main_window");
}
/** 任务栏闪一下。窗口在后台时，应用内的浮层用户看不见。 */
async function lingerRequestAttention() {
  return _0x2d1039("linger_request_attention");
}
function lingerOnRefundState(_0xcb) {
  return _0x166b33("refund:state", _0x1a2b3c => {
    _0xcb(_0x1a2b3c.payload);
  });
}
function lingerOnScreenState(_0xcb) {
  return _0x166b33("screen:state", _0x2b3c4d => {
    _0xcb(_0x2b3c4d.payload);
  });
}
/**
 * 把系统标题栏染成某个主题的颜色。
 *
 * 颜色表在后端（`commands/titlebar.rs`），这里只递主题 id——启动时窗口显示在 JS 之前，
 * 后端本来就得自带一份色表，两边各存一份的话迟早对不上。
 *
 * 调用点只有 `AppShell` 的主题 watchEffect 一处。它读的是「预览值 ?? 已保存值」，
 * 所以预览与保存两种情况都会流经这里，不必在保存那条路上再补一次。
 */
async function lingerApplyTitlebarTheme(_0xthemeId) {
  return _0x2d1039("linger_apply_titlebar_theme", {
    themeId: _0xthemeId
  });
}
async function Ce() {
  return _0x2d1039("auto_chat_pause");
}
async function we() {
  return _0x2d1039("auto_chat_resume");
}
async function Q(_0x3017e0 = "keep_success") {
  return _0x2d1039("auto_chat_stop", {
    stopMode: _0x3017e0
  });
}
async function Te() {
  return Q("stop_all");
}
async function Ee(_0x391bfc) {
  return _0x2d1039("auto_chat_pause_task", {
    taskId: _0x391bfc
  });
}
async function De(_0x236c2b) {
  return _0x2d1039("auto_chat_resume_task", {
    taskId: _0x236c2b
  });
}
async function Oe(_0x5624b1) {
  return _0x2d1039("auto_chat_retry_task", {
    taskId: _0x5624b1
  });
}
async function ke(_0x1b23b3, _0x25a905, _0x3ad5e5, _0x1dc67d) {
  return _0x2d1039("auto_chat_start_sidebar_retry", {
    sessionId: _0x1b23b3,
    targetClientId: _0x25a905,
    port: _0x3ad5e5,
    retryText: _0x1dc67d
  });
}
async function Ae(_0x4bb632) {
  return _0x2d1039("auto_chat_stop_sidebar_retry", {
    sessionId: _0x4bb632
  });
}
async function $(_0x4f3c05) {
  return _0x2d1039("auto_chat_delete_task", {
    taskId: _0x4f3c05
  });
}
async function je() {
  return _0x2d1039("auto_chat_get_progress");
}
async function Me() {
  return _0x2d1039("auto_chat_network_debug");
}
async function Ne(_0x53e437, _0x48cedc) {
  return _0x2d1039("auto_chat_switch_network_type", {
    clientId: _0x53e437,
    networkType: _0x48cedc
  });
}
async function Pe(_0x535100) {
  return _0x2d1039("auto_chat_set_port", {
    port: _0x535100
  });
}
async function Fe() {
  return _0x2d1039("auto_chat_get_port");
}
async function Ie(_0x2d94e4) {
  return _0x2d1039("auto_chat_set_confirm_fallback_seconds", {
    seconds: _0x2d94e4
  });
}
export async function lingerReplyDeliveryStatus(sessionId, deliveryId) {
  return _0x2d1039("reply_delivery_status", { sessionId, deliveryId });
}
async function Le() {
  return _0x2d1039("auto_chat_get_confirm_fallback_seconds");
}
function Re(_0x42d17b) {
  return _0x166b33("auto-chat:progress", _0x3ad4b5 => {
    _0x42d17b(_0x3ad4b5.payload);
  });
}
export { lingerStopSession, lingerStopSessions, lingerSetComposerMode, lingerSetComposerModel, lingerGetSessionModel, lingerSetSessionModel, lingerResolveComposerDecision, lingerOnSessionReply, lingerOnOpenSession, lingerPickReplySoundFile, lingerPlayReplySound, lingerFocusMainWindow, lingerRequestAttention, lingerApplyTitlebarTheme, lingerPreviewBatch, lingerListModes, lingerListPanelConfig, lingerListCursorModels, lingerMobileSyncStatus, lingerMobileOpenPair, lingerOpenExternal, lingerRefundGetState, lingerRefundUpdateConfig, lingerRefundSetToken, lingerRefundSetCard, lingerRefundCheckToken, lingerRefundRunNow, lingerRefundCancel, lingerRefundClearLog, lingerRefundDisclosure, lingerOnRefundState, lingerScreenGetState, lingerScreenCancel, lingerOnScreenState, lingerMirrorSubscribe, lingerMirrorUnsubscribe, lingerMirrorGet, lingerMirrorStepBody, lingerOnMirrorSteps, lingerResolveExclusiveWait, lingerCreateGroupSession, lingerCreateGrokSession, lingerCreateAcpSession, lingerCreateChatgptDesktopSession, lingerCreateAntigravitySession, lingerListAntigravitySummaries, lingerSyncAntigravitySessions, lingerGetAntigravityStatus, lingerEnsureGrokSession, lingerGetGrokBotStatus, lingerListGrokBotAgents, lingerFocusGrokBotAgent, lingerCreateGrokBotSession, lingerDeleteGrokBotAgentGroup, lingerListSessionWorkspaces, se as $, Ae as A, X as At, f as B, Oe as C, g as Ct, Se as D, s as Dt, xe as E, Y as Et, l as F, C as Ft, d as G, T as H, k as I, de as It, L as J, te as K, ee as L, M as Lt, b as M, R as Mt, P as N, z as Nt, ke as O, _ as Ot, F as P, E as Pt, V as Q, x as R, De as S, c as St, Pe as T, G as Tt, m as U, p as V, u as W, J as X, I as Y, a as Z, Me as _, oe as _t, ae as a, w as at, be as b, o as bt, y as c, B as ct, Le as d, pe as dt, i as et, Fe as f, me as ft, ye as g, ue as gt, _e as h, q as ht, re as i, N as it, Ne as j, h as jt, Q as k, v as kt, Te as l, W as lt, ve as m, he as mt, Z as n, n as nt, ie as o, O as ot, je as p, ge as pt, ne as q, ce as r, A as rt, H as s, Re as st, le as t, r as tt, $ as u, K as ut, Ce as v, fe as vt, Ie as w, D as wt, we as x, j as xt, Ee as y, U as yt, S as z };
