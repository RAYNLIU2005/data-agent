const cordisRoot = Symbol.for('cordis.root');
// A verified turn has a Verified turns can run for up to 20 minutes. Allow time for admission and delivery.
const drainTimeoutMs = 24 * 60_000;

export function mountDrainingChat(ctx, mount, mark, timeoutMs = drainTimeoutMs) {
  const work = new Set();
  let closing = false;
  let drained;
  function admit() {
    if (closing) return;
    const release = () => {
      if (work.delete(release) && work.size === 0) drained?.();
    };
    work.add(release);
    return release;
  }

  // Cordis disposes sibling effects in parallel. Keep the chat effects in a
  // separate fiber so the loader can await the drain before disposing them.
  const runtime = ctx[cordisRoot].plugin({
    name: 'manufacturing-analyst-desktop-chat',
    inject: ['im', 'agents', 'tools', 'agentTeams', 'llm', 'skills'],
    apply(chatCtx) { mount(chatCtx, admit); },
  });
  ctx.effect(() => async () => {
    closing = true;
    try {
      if (work.size > 0) {
        mark('chat-reload', {status: 'draining', active: work.size});
        let timer;
        const status = await new Promise(resolve => {
          drained = () => resolve('drained');
          timer = setTimeout(() => resolve('drain-timeout'), timeoutMs);
          timer.unref?.();
        });
        clearTimeout(timer);
        mark('chat-reload', {status, active: work.size});
      }
    } finally {
      await runtime.dispose();
    }
  });
  return runtime;
}
