// Materialize sequenced wire deltas into the existing full-state UI contract.
// Message objects are retained for search/export; unchanged bodies never cross
// IPC again after the first baseline.
export function createDesktopStateSync({ invoke, warn = error => console.warn('[desktop-state]', error) }) {
  let state = null, epoch = null, sequence = 0, fetching = null;
  const listeners = new Set();
  const gap = () => new Error('Desktop state sequence or message gap');
  // Each listener can edit its own arrays and message fields. Capture the
  // current snapshot, but only copy the level the listener actually reads.
  function withLazyList(owner, key, copyItem) {
    let source = owner[key] || [];
    let list;
    return {
      ...owner,
      get [key]() {
        if (source) {
          list = source.map(copyItem);
          source = null;
        }
        return list;
      },
      set [key](value) {
        source = null;
        list = value;
      }
    };
  }
  const copyMessage = message => ({ ...message });
  const exposeSession = row => withLazyList(row, 'messages', copyMessage);
  function expose() {
    return withLazyList(state, 'sessions', exposeSession);
  }

  function apply(frame) {
    const sync = frame?.desktopSync;
    if (!sync) { state = frame; epoch = null; sequence = 0; return true; }
    if (sync.kind === 'batch') {
      let changed = false;
      for (const item of frame.frames || []) changed = apply(item) || changed;
      return changed;
    }
    if (sync.kind === 'snapshot') {
      if (epoch === sync.epoch && sync.sequence < sequence) return false;
      if (!Array.isArray(frame.state?.sessions)) throw gap();
      state = frame.state; epoch = sync.epoch; sequence = sync.sequence;
      return true;
    }
    if (sync.kind !== 'delta' || !state || sync.epoch !== epoch) throw gap();
    if (sync.sequence <= sequence) return false;
    if (sync.baseSequence !== sequence) throw gap();
    // Build locally before committing, so a malformed/missing patch cannot
    // leave half-applied rows in the visible state.
    const next = { ...state, ...(frame.rootPatch || {}) };
    for (const key of frame.removedFields || []) delete next[key];
    const rows = new Map(state.sessions.map(row => [row.id, row]));
    for (const id of frame.removedSessions || []) rows.delete(id);
    for (const meta of frame.sessionUpserts || []) {
      rows.set(meta.id, { ...meta, messages: rows.get(meta.id)?.messages || [] });
    }
    for (const patch of frame.messagePatches || []) {
      const row = rows.get(patch.sessionId);
      if (!row || !Array.isArray(patch.order) || !Array.isArray(patch.upserts)) throw gap();
      const messages = new Map((row.messages || []).map(message => [message.id, message]));
      for (const message of patch.upserts) messages.set(message.id, message);
      if (patch.order.some(id => !messages.has(id))) throw gap();
      rows.set(row.id, { ...row, messages: patch.order.map(id => messages.get(id)) });
    }
    const order = frame.sessionOrder || state.sessions.map(row => row.id).filter(id => rows.has(id));
    if (order.length !== rows.size || new Set(order).size !== order.length || order.some(id => !rows.has(id))) throw gap();
    next.sessions = order.map(id => rows.get(id));
    for (const row of next.sessions) {
      if (row.messageCount != null && row.messages.length !== row.messageCount) throw gap();
    }
    state = next; sequence = sync.sequence;
    return true;
  }

  async function fetchState(forceBaseline = false) {
    if (fetching) return fetching;
    const request = (async () => {
      let frame;
      try {
        frame = await invoke('get_desktop_state', !forceBaseline && epoch
          ? { knownEpoch: epoch, knownSequence: sequence } : {});
      } catch (error) {
        // Compatibility with old executables; real transport failures must
        // remain visible instead of silently fetching the entire library.
        if (!/unknown|not found|not registered|does not exist/i.test(String(error))) throw error;
      }
      if (!frame?.desktopSync) {
        const legacy = await invoke('get_state');
        apply(legacy); return expose();
      }
      try { apply(frame); }
      catch {
        // A gap outside the bounded backend replay window needs one baseline.
        const baseline = await invoke('get_desktop_state', {});
        if (baseline?.desktopSync?.kind !== 'snapshot') throw gap();
        apply(baseline);
      }
      if (!state) throw gap();
      return expose();
    })();
    fetching = request;
    try { return await request; }
    finally { if (fetching === request) fetching = null; }
  }

  async function receive(frame) {
    let changed;
    try { changed = apply(frame); }
    catch {
      try { await fetchState(true); changed = true; }
      catch (error) { warn(error); return; }
    }
    if (changed) for (const listener of listeners) {
      try { listener(expose()); } catch (error) { warn(error); }
    }
  }

  async function subscribe(listener, listen) {
    listeners.add(listener);
    let unlisten;
    try {
      unlisten = await listen(receive);
      // Decisions and model state may already be pending before the view mounts.
      // Reuse the shared baseline instead of waiting for an unrelated push.
      if (!state) {
        try { await fetchState(); }
        catch (error) { warn(error); } // Keep listening so a later push can recover.
      }
      if (state && listeners.has(listener)) listener(expose());
      return () => { listeners.delete(listener); return unlisten(); };
    } catch (error) { listeners.delete(listener); if (unlisten) await unlisten(); throw error; }
  }
  return { fetchState, subscribe, receive };
}
