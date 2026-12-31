import analyst from '#analyst';
// The Lark adapter removes only this application's own reaction. The text receipt uses DSH's durable operation key.
export function feedback(mark) {
  const active = new Map();
  function end(key) {
    const s = active.get(key);
    if (!s) return;
    active.delete(key);
    clearTimeout(s.timer);
    void s.added.then(ok => {
      if (ok) return s.bot.deleteReaction({
        id: s.mid
      }, 'Typing');
    }).catch(() => mark('feedback', {
      status: 'reaction-cleanup-failed'
    }));
  }
  function begin(e, mid, reply, loadedSkill) {
    const key = e.message.key;
    if (active.has(key)) return active.get(key).ack;
    const s = {
      bot: e.bot,
      mid
    };
    active.set(key, s);
    s.added = Promise.resolve().then(() => e.bot.createReaction({
      id: mid
    }, 'Typing')).then(() => true, () => {
      mark('feedback', {
        status: 'reaction-unavailable'
      });
      return false;
    });
    s.timer = setTimeout(() => end(key), 180000);
    s.timer.unref?.();
    const receipt = loadedSkill ? '已加载 ' + loadedSkill + ' 技能和市场部业务记忆，正在分析。' : '收到，正在处理你的问题。';
    return s.ack = Promise.resolve().then(() => reply(receipt, {
      operationId: analyst.namespace + ':received:' + mid
    })).then(r => mark('ack', {
      status: r?.status ?? 'unknown',
      ...(loadedSkill ? {
        skill: loadedSkill
      } : {})
    }), () => mark('ack', {
      status: 'failed'
    }));
  }
  return {
    begin,
    end,
    close() {
      for (const key of active.keys()) end(key);
    }
  };
}
