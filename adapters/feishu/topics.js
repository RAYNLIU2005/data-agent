import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, renameSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
const valid = x => typeof x === 'string' && /^(?:om|omt)_[a-zA-Z0-9_-]{1,160}$/.test(x);
const digest = x => createHash('sha256').update(JSON.stringify(x)).digest('hex');

export function enclosingChat(ref) {
  return ref?.type === 'thread' ? ref.parent : ref;
}

export function isGroupChat(ref) {
  return ['group', 'topic'].includes(enclosingChat(ref)?.type);
}

export function matchesThread(ref, parent, root) {
  return ref?.type === 'thread' && Boolean(parent) && ['group', 'topic'].includes(parent.type)
    && valid(root) && root.startsWith('om_') && ref.rootMessageId === root
    && ref.parent?.id === parent.id && ref.parent?.type === parent.type && ref.id === `${parent.id}#${root}`;
}

// The host allows a reply to stay in the admitted chat or move from a root message to its own child chat.
export function boundReplyChat(message, target) {
  const source = message?.chat;
  if (!source || !target || source.bot !== target.bot) return;
  if (source.key === target.key) return source;
  const root = message.referrer?.messageId;
  if (target.parent === source.key && target.rootMessage === message.key && message.referrer?.chatId === source.ref?.id
    && matchesThread(target.ref, source.ref, root) && target.key === `${target.bot}|${target.ref.id}`) return target;
}

// A file per scoped platform thread, never chat text or identity credentials. Fail closed on corrupt aliases.
export function topicResolver(dir) {
  mkdirSync(dir, {
    recursive: true,
    mode: 0o700
  });
  return (scope, mid, root, thread) => {
    if (!valid(mid) || root && !valid(root) || thread && !valid(thread)) throw Error('INVALID_TOPIC');
    const aliases = [...new Set([root, thread, mid].filter(Boolean))];
    const paths = aliases.map(x => join(dir, digest([scope, x])));
    const old = paths.map(p => {
      try {
        const v = readFileSync(p, 'utf8');
        if (!valid(v)) throw Error('INVALID_TOPIC');
        return v;
      } catch (e) {
        if (e.code === 'ENOENT') return null;
        throw e;
      }
    });
    const seen = new Set(old.filter(Boolean));
    if (seen.size > 1) throw Error('TOPIC_CONFLICT');
    const anchor = [...seen][0] ?? root ?? thread ?? mid;
    paths.forEach((p, i) => {
      if (old[i] === null) {
        writeFileSync(p + '.tmp', anchor, {
          mode: 0o600
        });
        renameSync(p + '.tmp', p);
      }
    });
    return anchor;
  };
}
