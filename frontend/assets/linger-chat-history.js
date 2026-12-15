// Desktop history paging. Keep native wheel/keyboard scrolling and preserve a
// keyed, visible message across prepends and late image/mirror measurements.
export function createChatHistoryPager({ getBox, getSessionId, hasMore, extend, nextTick, pause, setState }) {
  let generation = 0, pending = null, frame = 0, anchor = null;
  let resize = null, mutations = null, observedBox = null, expanded = false, failed = false;
  let expectedTop = null, lastTop = 0;
  const state = (loading = false, error = false) => setState({ loading, error, expanded });
  const nearTop = box => box.scrollTop <= Math.min(240, box.clientHeight * .4);
  const capture = box => {
    const top = box.getBoundingClientRect().top;
    for (const row of box.querySelectorAll('[data-linger-message-id]')) {
      const rect = row.getBoundingClientRect();
      if (rect.bottom > top && rect.top < top + box.clientHeight) {
        return { id: row.getAttribute('data-linger-message-id'), offset: rect.top - top };
      }
    }
    return null;
  };
  function restore() {
    const box = getBox();
    if (!anchor || !box || !box.isConnected) return;
    const row = box.querySelector('[data-linger-message-id="' + CSS.escape(anchor.id) + '"]');
    if (!row) { anchor = null; return; }
    const delta = row.getBoundingClientRect().top - box.getBoundingClientRect().top - anchor.offset;
    if (Math.abs(delta) > .5) box.scrollTop += delta;
    expectedTop = box.scrollTop;
    lastTop = box.scrollTop;
  }
  function observe() {
    const box = getBox();
    if (!box) return;
    resize?.disconnect();
    if (typeof ResizeObserver !== 'undefined') {
      resize ||= new ResizeObserver(restore);
      for (const child of box.children) resize.observe(child);
    }
    if (observedBox !== box && typeof MutationObserver !== 'undefined') {
      mutations?.disconnect();
      observedBox = box;
      mutations = new MutationObserver(() => { if (anchor) { observe(); restore(); } });
      mutations.observe(box, { childList: true });
    }
  }
  function release() {
    anchor = null;
    expectedTop = null;
    resize?.disconnect();
    mutations?.disconnect();
    observedBox = null;
  }
  function cancel() {
    generation++;
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
    pending = null;
    release();
    failed = false;
    state();
  }
  function reset() {
    cancel();
    expanded = false;
    lastTop = 0;
    state();
  }
  function load(all = false) {
    if (pending) return pending;
    const box = getBox(), sessionId = getSessionId(), ticket = generation;
    if (!box || !sessionId || !hasMore()) return Promise.resolve(false);
    pause();
    failed = false;
    state(true);
    pending = (async () => {
      try {
        // Let the loading control paint without delaying fast local pages.
        await nextTick();
        await new Promise(resolve => requestAnimationFrame(resolve));
        if (ticket !== generation || sessionId !== getSessionId()) return false;
        // Capture immediately before the mutation, so input while awaiting the
        // frame is respected. Total height deltas would include live output.
        anchor = capture(box);
        await extend(all);
        await nextTick();
        if (ticket !== generation || sessionId !== getSessionId()) return false;
        expanded = true;
        state();
        await nextTick();
        restore();
        observe();
        return true;
      } catch (error) {
        if (ticket === generation) { failed = true; state(false, true); release(); }
        console.warn('[linger] History page failed', error);
        return false;
      } finally {
        if (ticket === generation) pending = null;
      }
    })();
    return pending;
  }
  function onScroll(userReading, upwardIntent = false) {
    const box = getBox();
    if (!box) return;
    const movingUp = upwardIntent || box.scrollTop < lastTop - .5;
    lastTop = box.scrollTop;
    if (anchor && expectedTop !== null && Math.abs(box.scrollTop - expectedTop) <= 1) return;
    if (expectedTop !== null && Math.abs(box.scrollTop - expectedTop) > 1) release();
    if (!userReading || !movingUp || pending || frame || failed || !hasMore() || !nearTop(box)) return;
    // One page per actual scroll; restoration/resize cannot drain the archive.
    frame = requestAnimationFrame(() => {
      frame = 0;
      if (getBox() === box && nearTop(box)) void load();
    });
  }
  return { load, onScroll, release, cancel, reset, destroy: reset };
}
