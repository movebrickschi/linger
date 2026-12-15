// Direct clients have one queue consumer. Keep the head reserved until its
// receipt is known; removing and re-enqueuing it races Vue's wait watcher.
const sending = new WeakMap();
const retries = new WeakMap();

function lifecycle(store, id) {
  return store.sessions?.find(row => row.id === id)?.chatgptLifecycle;
}

function lifecycleBlocked(current) {
  return !!current && (current.state !== "active" || Number.isSafeInteger(current.automationPausePending));
}

export function lingerOutboxLifecycleHeld(store, id, item) {
  const current = lifecycle(store, id);
  return lifecycleBlocked(current) || (!!current && (item.lifecycleRevision ?? 0) !== current.revision);
}

// A newly ready wait/idle state supersedes a busy retry's timer. Keep the
// evidence stable across unrelated state pushes so a busy client is not polled
// in a reactive loop. Parked waits never authorize another attempt.
export function lingerOutboxReadiness(store, id) {
  if (lifecycleBlocked(lifecycle(store, id))) return "";
  const front = store.session_fronts?.[id];
  if (front?.parked) return "";
  const status = store.session_runtime_statuses?.[id]?.status;
  if (front && store.session_queue_counts?.[id] > 0) return "wait:" + (front.requestId || "ready");
  if (status === "replying") return "";
  if (status === "waitingUser") return "wait:" + (front?.requestId || "ready");
  return "idle";
}

export function lingerDedicatedOutbox(store, id) {
  const head = store.outbox_by_session?.[id]?.[0];
  if (!head || head.type === "restore" || head.targetHandoff) return false;
  const session = (store.sessions || []).find(row => row.id === id);
  const platform = session?.platform || session?.extra?.platform || "";
  return ["chatgpt", "grok", "grok-bot", "claude", "kiro", "antigravity"].includes(platform) ||
    /^(chatgpt|grok|grokbot|claude|kiro|antigravity)-/.test(id);
}

export function lingerCanAdvanceQueuedSend(store, id, head) {
  if (!head?.deliveryId || head.type === "restore" || head.targetHandoff || head.deliveryAccepted ||
      head.legacyDeliveryUnverified || head.sendError || head._lingerRestarting || head.reconciling) return false;
  if (lingerOutboxLifecycleHeld(store, id, head)) return false;
  // The current attempt marks its receipt unknown until IPC returns. After it
  // settles, recheck the same head and only proceed on a definite busy response.
  return head._lingerSending || !head.deliveryUnknown && !store.isOutboxHeadEditing?.(id, true);
}

export async function lingerAdvanceQueuedSend(store, id, head, afterUserMessageId, wake) {
  let pending;
  while ((pending = sending.get(store)?.get(id)) && store.outbox_by_session?.[id]?.[0] === head) {
    await pending;
  }
  if (store.outbox_by_session?.[id]?.[0] !== head || !lingerCanAdvanceQueuedSend(store, id, head)) return false;
  return lingerDispatchQueuedSend(store, id, wake, false, false, afterUserMessageId);
}

function persist(store) {
  try {
    const save = store.persistOutboxChecked || store.persistOutbox;
    return typeof save === "function" && save.call(store) === true;
  } catch { return false; }
}

function storageFailure(item) {
  item.storageError = item.deliveryAccepted
    ? "原消息已确认受理，但本地队列记录保存失败；已暂停，重试只保存记录。"
    : item.deliveryUnknown
      ? "本地队列保存失败；原提交结果仍待核对，记录仅保留在当前窗口。"
      : "本地队列保存失败，已暂停发送；内容保留在当前窗口，请释放存储空间后重试。";
  item.sendError = item.storageError;
}

// Only an explicit "checked the original chat; not sent" action may replace an
// uncertain intent. Ordinary wakeups and status checks retain the original ID.
export async function lingerRestartQueuedSend(store, id, item, wake) {
  if (!item || item.type === "restore" || item.targetHandoff || store.outbox_by_session?.[id]?.[0] !== item ||
      !item.deliveryUnknown || item.deliveryAccepted || item._lingerSending ||
      item.reconciling || item._lingerRestarting) return false;
  item._lingerRestarting = true;
  const originalId = item.deliveryId, draft = item.draft;
  const images = JSON.stringify(item.images || []);
  try {
    // A late ACK wins over the user's retry. Never rotate an accepted intent.
    if (!item.legacyDeliveryUnverified && await lingerDispatchQueuedSend(store, id, wake, true)) return true;
    if (store.outbox_by_session?.[id]?.[0] !== item || item.deliveryId !== originalId ||
        item.draft !== draft || JSON.stringify(item.images || []) !== images ||
        item.deliveryAccepted || item.storageError) return false;
    // A read-only check may establish definite rejection. Its original ID can
    // then use the ordinary explicit retry, without replacing that identity.
    if (!item.deliveryUnknown) return item.sendError ? await lingerDispatchQueuedSend(store, id, wake, true) : false;
    const fields = ["deliveryId", "deliveryUnknown", "legacyDeliveryUnverified", "sendError", "storageError",
      "_lingerRetryAt", "_lingerRetryReadiness", "_lingerRetryConfirmation", "replacedDeliveryIds"];
    const before = new Map(fields.map(key => [key, { present: Object.hasOwn(item, key), value: item[key] }]));
    item.deliveryId = "desktop-" + (globalThis.crypto?.randomUUID?.() || Date.now().toString(36) + "-" + Math.random().toString(36).slice(2));
    item.replacedDeliveryIds = [...(item.replacedDeliveryIds || []), originalId].filter(Boolean);
    item.deliveryUnknown = false;
    delete item.legacyDeliveryUnverified;
    delete item._lingerRetryAt;
    delete item._lingerRetryReadiness;
    delete item._lingerRetryConfirmation;
    item.sendError = "";
    item.storageError = "";
    if (!persist(store)) {
      for (const [key, saved] of before) {
        if (saved.present) item[key] = saved.value;
        else delete item[key];
      }
      storageFailure(item);
      return false;
    }
    return await lingerDispatchQueuedSend(store, id, wake, true);
  } finally { delete item._lingerRestarting; }
}

export async function lingerDispatchQueuedSend(store, id, wake, explicit = false, readOnly = false, afterUserMessageId) {
  const item = store.outbox_by_session?.[id]?.[0];
  if (!item || item.type === "restore" || item.targetHandoff) return false;
  if (item.legacyDeliveryUnverified) return false;
  if (item.deliveryAccepted) {
    if (!explicit) return false;
    try {
      if (store.acknowledgeOutboxItem?.(id, item._key, item.deliveryId) === true) return true;
      if (!store.acknowledgeOutboxItem && persist(store)) {
        store.removeOutboxItem(id, item._key);
        if (persist(store)) return true;
      }
      storageFailure(item); return false;
    } catch { storageFailure(item); return false; }
  }
  let active = sending.get(store);
  if (!active) sending.set(store, active = new Map());
  if (active.has(id) || item._lingerSending) return false;
  const readiness = lingerOutboxReadiness(store, id);
  const newlyReady = !!readiness && readiness !== item._lingerRetryReadiness;
  if (!explicit && (item.deliveryUnknown || item.sendError ||
      item._lingerRetryAt > Date.now() && !newlyReady && !afterUserMessageId)) return false;
  if (store.isOutboxHeadEditing?.(id, explicit || newlyReady || !!afterUserMessageId) && !(explicit && (item.deliveryUnknown || item.sendError))) return false;
  let release;
  active.set(id, new Promise(resolve => { release = resolve; }));
  const oldTimer = retries.get(store);
  if (oldTimer?.has(id)) { clearTimeout(oldTimer.get(id)); oldTimer.delete(id); }
  const previousUnknown = !!item.deliveryUnknown;
  const previousError = item.sendError || "";
  const current = lifecycle(store, id);
  if (!previousUnknown && !readOnly && (lifecycleBlocked(current) ||
      !explicit && lingerOutboxLifecycleHeld(store, id, item))) {
    active.delete(id);
    release();
    return false;
  }
  if (explicit && !previousUnknown && !readOnly) item.lifecycleRevision = current?.revision ?? 0;
  let accepted = false, needsPersist = true, busy = false;
  const retireCancelled = (receipt) => {
    item.deliveryUnknown = false;
    item.sendError = receipt.error || receipt.message || "原消息已在发送前取消，请重新发送";
    if (typeof store.acknowledgeOutboxItem === "function") {
      if (store.acknowledgeOutboxItem(id, item._key, item.deliveryId) === true) needsPersist = false;
      else storageFailure(item);
    } else {
      store.removeOutboxItem(id, item._key);
    }
    return false;
  };
  item.deliveryId ||= "desktop-" + (globalThis.crypto?.randomUUID?.() || Date.now().toString(36) + "-" + Math.random().toString(36).slice(2));
  item._lingerSending = true;
  // A reload during IPC must reconcile this intent, never submit it afresh.
  item.deliveryUnknown = true;
  if (!readOnly) item.sendError = "";
  item.storageError = "";
  try {
    if (!persist(store)) {
      item.deliveryUnknown = previousUnknown;
      storageFailure(item);
      return false;
    }
    if (previousUnknown || readOnly) {
      // Native clients without a durable ledger cannot safely treat another
      // submit as a status check. Query only, on every platform and engine.
      const receipt = await store.replyDeliveryStatus?.(id, item.deliveryId);
      if (receipt?.deliveryCancelled === true) return retireCancelled(receipt);
      accepted = receipt?.ok === true && receipt.accepted === true;
      if (!accepted) {
        item.deliveryUnknown = previousUnknown || !!receipt?.pending;
        if (readOnly && !item.deliveryUnknown) item.sendError = previousError || "未查到受理回执，内容已保留，可重试发送";
        if (receipt?.deliveryRejected === true && !receipt.deliveryUnknown && !receipt.pending) {
          item.deliveryUnknown = false;
          item.sendError = receipt.error || "原消息发送失败，内容已保留，请重试";
        }
        return false;
      }
    } else {
      const images = Array.isArray(item.images) ? item.images : [];
      accepted = (afterUserMessageId || images.length) && store.submitReplyPayload
        ? await store.submitReplyPayload(id, item.draft || "", images, item.deliveryId, item.recycleVersion ?? 0, afterUserMessageId, item.lifecycleRevision ?? 0)
        : await store.submitReply(id, item.draft || "", item.deliveryId, item.recycleVersion ?? 0, item.lifecycleRevision ?? 0);
    }
    if (accepted) {
      item.deliveryAccepted = true;
      item.deliveryUnknown = false;
      // A withdrawal or another session update cannot remove a different head.
      if (typeof store.acknowledgeOutboxItem === "function") {
        if (store.acknowledgeOutboxItem(id, item._key, item.deliveryId) === true) needsPersist = false;
        else storageFailure(item);
      } else if (persist(store)) {
        store.removeOutboxItem(id, item._key);
      } else storageFailure(item);
      item.clearCb?.();
      delete item.clearCb;
      return true;
    }
    item.deliveryUnknown = previousUnknown;
    if (!previousUnknown) {
      // false means definitely busy, not a failed or ambiguous delivery.
      busy = true;
      item._lingerRetryReadiness = readiness;
      item._lingerRetryAt = Date.now() + 4000;
      let timers = retries.get(store);
      if (!timers) retries.set(store, timers = new Map());
      if (!timers.has(id) && wake) {
        timers.set(id, setTimeout(() => { timers.delete(id); wake(); }, 4000));
      }
    }
    return false;
  } catch (error) {
    if (error?.deliveryCancelled === true) return retireCancelled(error);
    if (accepted) { item.deliveryAccepted = true; item.deliveryUnknown = false; storageFailure(item); return true; }
    const message = String(error?.message || error || "发送失败");
    if (message.includes("session_recycled:")) {
      store.removeOutboxItem(id, item._key);
      return false;
    }
    item.deliveryUnknown = previousUnknown || !!error?.deliveryUnknown || message.includes("delivery_unknown") || message.includes("尚未确认发送结果");
    item.sendError = item.deliveryUnknown ? "" : readOnly ? previousError || message : message;
    return false;
  } finally {
    delete item._lingerSending;
    active.delete(id);
    release();
    if (needsPersist && !persist(store)) {
      storageFailure(item);
      const timers = retries.get(store);
      if (timers?.has(id)) { clearTimeout(timers.get(id)); timers.delete(id); }
    }
    // Readiness may have changed while IPC held the head. The watcher already
    // ran during that reservation; schedule its missed wake after releasing it.
    const readyNow = lingerOutboxReadiness(store, id);
    if (busy && !item.sendError && readyNow && readyNow !== readiness && wake) {
      // Let all callers' await/finally release their flush reservations too.
      setTimeout(wake, 0);
    }
  }
}
