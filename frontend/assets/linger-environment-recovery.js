// One bounded recovery per problem, scoped by client/workspace. Checks may run
// often; mutations must not. A healthy check resets the incident's retry budget.
export function createEnvironmentRecovery({ ref, now = Date.now, cooldownMs = 60000, maxAttempts = 2, timeoutMs = 45000 }) {
  const state = ref({});
  const pending = new Map();
  let disposed = false;
  const update = (key, value) => {
    if (!disposed) state.value = { ...state.value, [key]: value };
  };
  function clear(key) {
    if (disposed || pending.has(key) || !state.value[key]) return;
    const next = { ...state.value };
    delete next[key];
    state.value = next;
  }
  async function attempt(key, repair, active = () => true) {
    if (disposed || !active()) return;
    if (pending.has(key)) return pending.get(key);
    const previous = state.value[key];
    if (previous && (previous.attempts >= maxAttempts || now() < previous.nextAt)) return;
    update(key, { ...previous, pending: true, inflight: true, attempts: (previous?.attempts || 0) + 1, nextAt: now() + cooldownMs });
    let timer;
    const work = Promise.resolve().then(async () => {
      if (disposed || !active()) { clearPending(); return; }
      try {
        await repair(); // The callback must verify recovery, not just a write ACK.
        update(key, { ...state.value[key], pending: false, failed: false, error: '' });
      } catch (error) {
        update(key, { ...state.value[key], pending: false, failed: true, error: String(error?.message || error) });
      }
    }).finally(() => {
      clearTimeout(timer);
      pending.delete(key);
      update(key, { ...state.value[key], inflight: false });
      if (!disposed && state.value[key]?.pending) clear(key);
    });
    function clearPending() { update(key, { ...state.value[key], pending: false }); }
    // Keep the mutation lock even after a timeout. A hung invocation must not
    // cause another write while its outcome is still unknown.
    const operation = Promise.race([work, new Promise(resolve => {
      timer = setTimeout(() => {
        update(key, { ...state.value[key], pending: false, failed: true, error: '自动恢复超时，请重新检查。' });
        resolve();
      }, timeoutMs);
    })]);
    pending.set(key, operation);
    return operation;
  }
  return { state, attempt, clear, dispose() { disposed = true; } };
}
