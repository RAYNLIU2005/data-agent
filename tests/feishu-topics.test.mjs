import './offline.mjs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import {mkdtempSync, realpathSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {root} from '../scripts/files.mjs';

// The topic test uses a plain-text fixture and exercises native card delivery without a Markdown dependency.
registerHooks({resolve(name, context, next) {
  if (name !== 'mdast-util-from-markdown') return next(name, context);
  const parser = `export function fromMarkdown(source) {
    if (source !== '已完成分析。') throw Error('unexpected Markdown fixture');
    return {type: 'root', children: []};
  }`;
  return {shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(parser)};
}});

test('Feishu groups open one DSH session per topic and keep replies in the admitted topic', async t => {
  const state = mkdtempSync(join(realpathSync(tmpdir()), 'agent-topics-'));
  const plugin = join(root, 'dist/query-agent-test/plugin');
  const {default: p} = await import(join(plugin, 'analyst.js'));
  const {mountIngress} = await import(join(plugin, 'adapters/dsh/ingress.js'));
  const {mountOutput} = await import(join(plugin, 'adapters/dsh/output.js'));
  const {feedback} = await import(join(plugin, 'adapters/feishu/feedback.js'));
  const {nativeBinding} = await import(join(plugin, 'adapters/feishu/native-card.js'));
  const {createCsvExport} = await import(join(plugin, 'adapters/feishu/csv-export.js'));
  const life = new AbortController();
  const ui = feedback(() => {});
  t.after(() => {
    life.abort();
    ui.close();
    rmSync(state, {recursive: true, force: true});
  });
  const handlers = new Map(), chats = new Map(), sessions = new Map(), outputRequests = new Map();
  const messages = [], replies = [], csv = [], resets = [], opened = [], marks = [];
  const bot = {
    id: `lark:${p.appId}`, selfId: 'ou_bot', createReaction: async () => {}, deleteReaction: async () => {},
    api: {uploadFile: async () => 'fixture-file'},
    async sendPayload(payload, target, {quote}) {
      assert.ok(['interactive', 'file'].includes(payload.msg_type));
      assert.equal(target.chat.type, 'thread');
      await reply(keyFor(target.chat.id), keyFor(quote));
      return {id: 'om_sent'};
    }
  };
  const keyFor = id => `${bot.id}|${id}`;
  const group = {id: 'oc_fixture', type: 'group'};
  const topic = {id: 'oc_topics', type: 'topic'};
  const room = ref => ({key: keyFor(ref.id), bot: bot.id, ref});
  const thread = (parent, rootMessageId) => ({
    ...room({id: `${parent.id}#${rootMessageId}`, type: 'thread', parent, rootMessageId}),
    parent: keyFor(parent.id), rootMessage: keyFor(rootMessageId)
  });
  const reply = async (chat, quote) => {
    replies.push({chat, quote});
    return {status: 'confirmed'};
  };
  let output;
  const ctx = {
    on: (name, fn) => handlers.set(name, fn),
    effect: fn => fn(),
    llm: {resolveModelInfo: async () => ({})},
    im: {
      sources: {provide() {}}, outputs: {register: value => { output = value; }},
      bot: () => bot, chat: key => chats.get(key),
      async threadChat(parent, rootMessage) {
        const target = thread(chats.get(parent).ref, rootMessage.split('|')[1]);
        opened.push(target.key);
        chats.set(target.key, target);
        return target;
      },
      send: (chat, _content, options) => reply(chat, options.quote),
      sessions: {
        get: key => sessions.get(key),
        deliveredTo: (key, id) => messages.find(m => m.delivery.trigger.key === id && sessions.get(key)?.sessionId === m.sid)?.sid,
        async ensure(spec) {
          const sessionId = sessions.get(spec.key)?.sessionId ?? `im-${sessions.size + 1}`;
          // RC2's stored session schema exposes the default chat, not a bindings array.
          const {bindings: _bindings, ...persisted} = spec;
          const record = {...persisted, sessionId, generation: 0};
          sessions.set(spec.key, record);
          return record;
        },
        agent: async id => ({session: {id}}),
        async reset(key) { resets.push(key); return true; }
      }
    }
  };
  const mark = (name, fields) => marks.push([name, fields.status]);
  mountIngress({
    ctx, mark, opts: {state, tenant: 'fixture', bot: bot.id}, life, outputRequests, ui,
    display: {attach: async () => {}, unnamed: () => false, name: async () => {}},
    admitWork: () => () => {}, grants: {enqueue() {}}, admitted: new Set(),
    sourceContinuity: {hints: () => []}, audit() {}, install() {}, auditSkills() {},
    csvAgent: {dispatch: async (event, facts) => csv.push({event, facts})}
  });
  const report = {type: 'ReportModel', title: '分析', components: [{type: 'answer', text: '已完成分析。'}]};
  mountOutput({
    ctx, mark, opts: {bot: bot.id}, outputRequests, life, audit() {}, expired: new Map(), outcome: a => a,
    presentation: {structuredReport: () => ({status: 'selected', text: '已完成分析。', report}), drop() {}}, ui
  });
  async function receive(id, {parent = group, root, threadId, text = '请分析本期趋势', mention = true, alterRaw, alterMessage} = {}) {
    const chat = threadId ? thread(parent, root ?? id) : room(parent);
    const sender = {id: 'ou_fixture'};
    const referrer = {event_id: `event_${id}`, chatType: parent.type, chatId: parent.id, messageId: id};
    const wire = {
      chat_type: parent.type === 'topic' ? 'group' : parent.type,
      chat_id: parent.id, message_id: id, create_time: Date.now(), message_type: 'text',
      content: JSON.stringify({text}), root_id: root, thread_id: threadId
    };
    const packet = {type: 'message', bot, message: {
      id, chat: chat.ref, sender, referrer, mentions: {self: mention},
      raw: {message: wire, sender: {tenant_key: 'fixture', sender_type: 'user', sender_id: {open_id: sender.id}}}
    }};
    alterRaw?.(packet.message);
    handlers.get('satori/receive')(packet);
    chats.set(chat.key, chat);
    const message = {key: keyFor(id), chat, referrer, sender, addressed: mention};
    alterMessage?.(message);
    const event = {
      bot, message, reply: (_content, _options) => reply(chat.key, message.key),
      async deliver(sid, delivery) { messages.push({sid, delivery}); }
    };
    return handlers.get('im/message')(event, () => assert.fail('unexpected pass-through'));
  }
  async function finish({sid, delivery}, chat) {
    const activity = {trigger: delivery.trigger, session: {sessionId: sid}, turn: 1, status: 'done',
      segments: [{kind: 'text', text: '已完成分析。'}]};
    await output.begin(activity, {chat, send: () => assert.fail('expected a native card')}).end(activity);
    return activity;
  }

  const first = await receive('om_first');
  assert.ok(first.sessions, JSON.stringify(marks));
  const firstTopic = thread(group, 'om_first').key;
  await finish(messages.at(-1), firstTopic);
  assert.equal(messages[0].delivery.trigger.chat.key, keyFor(group.id), 'retain the original host trigger');
  assert.deepEqual(replies, [
    {chat: firstTopic, quote: keyFor('om_first')},
    {chat: firstTopic, quote: keyFor('om_first')}
  ]);

  const second = await receive('om_second', {root: 'om_first'});
  assert.notDeepEqual(second.sessions, first.sessions, 'main timeline quotes open their own topics');
  const secondTopic = thread(group, 'om_second').key;
  const beforeMismatch = replies.length;
  await finish(messages.at(-1), firstTopic);
  assert.equal(replies.length, beforeMismatch, 'never publish to a sibling topic');

  const oldRecord = [...sessions.values()].find(s => s.sessionId === first.sessions[0]);
  assert.equal(oldRecord.bindings, undefined);
  const followup = await receive('om_follow', {root: 'om_first', threadId: 'omt_first'});
  assert.deepEqual(followup.sessions, first.sessions);
  assert.equal(sessions.get(oldRecord.key).chat, firstTopic);
  const activity = await finish(messages.at(-1), firstTopic);
  assert.deepEqual(replies.at(-1), {chat: firstTopic, quote: keyFor('om_follow')});
  assert.equal(nativeBinding(activity, {chat: firstTopic}, bot)?.target.chat.type, 'thread');
  assert.equal(nativeBinding(activity, {chat: secondTopic}, bot), undefined);
  assert.deepEqual(opened, [firstTopic, secondTopic]);

  const currentRecord = sessions.get(oldRecord.key);
  for (const wrong of [
    {chat: secondTopic}, {chat: keyFor(group.id)}, {chat: undefined}, {owner: 'different-analyst'},
    {bindings: []}, {bindings: null}, {bindings: [{chat: secondTopic, home: true}]}
  ]) {
    sessions.set(oldRecord.key, {...currentRecord, ...wrong});
    const beforeDeliveries = messages.length;
    const answer = await receive(`om_reject_${marks.length}`, {root: 'om_first', threadId: 'omt_first'});
    assert.equal(answer.sessions, undefined);
    assert.equal(messages.length, beforeDeliveries);
    assert.deepEqual(marks.at(-1), ['chat-in', 'delivery-failed']);
  }
  const parentChat = keyFor(group.id);
  sessions.set(oldRecord.key, {...currentRecord, chat: parentChat,
    bindings: [{chat: parentChat, home: true, thread: 'om_first'}]});
  const legacyFollowup = await receive('om_legacy_follow', {root: 'om_first', threadId: 'omt_first'});
  assert.deepEqual(legacyFollowup.sessions, first.sessions, 'migrate a verified legacy parent/topic binding');
  assert.equal(sessions.get(oldRecord.key).chat, firstTopic);

  const topicPost = await receive('om_topic', {parent: topic, threadId: 'omt_topic'});
  const topicFollowup = await receive('om_topic_follow', {parent: {...topic, type: 'group'}, root: 'om_topic', threadId: 'omt_topic'});
  assert.ok(topicPost.sessions);
  assert.deepEqual(topicFollowup.sessions, topicPost.sessions);
  assert.notDeepEqual(topicPost.sessions, first.sessions);

  const beforeDenied = replies.length;
  assert.equal((await receive('om_no_mention', {root: 'om_first', threadId: 'omt_first', mention: false})).kind, 'ignored');
  assert.equal((await receive('om_wrong_parent', {root: 'om_first', threadId: 'omt_first', alterRaw: m => {
    m.chat = {...m.chat, parent: {...group, id: 'oc_other'}};
  }})).kind, 'ignored');
  assert.equal((await receive('om_wrong_root', {root: 'om_first', threadId: 'omt_first', alterMessage: m => {
    m.chat = {...m.chat, rootMessage: keyFor('om_second')};
  }})).kind, 'ignored');
  assert.equal(replies.length, beforeDenied);

  await receive('om_reset', {root: 'om_first', threadId: 'omt_first', text: '/new'});
  assert.deepEqual(resets, [[...sessions.values()].find(s => s.sessionId === first.sessions[0]).key]);
  assert.deepEqual(replies.at(-1), {chat: firstTopic, quote: keyFor('om_reset')});
  await receive('om_csv', {root: 'om_first', threadId: 'omt_first', text: '/csv fixture.orders'});
  await receive('om_csv_root', {text: '/csv-test'});
  assert.equal(csv.length, 2);
  const exportCsv = createCsvExport({signal: life.signal, mark, lookup: () => assert.fail('fixture must not query Gateway')});
  assert.equal((await exportCsv(csv[0].event, csv[0].facts, {sample: true})).status, 'confirmed');
  assert.deepEqual(replies.at(-1), {chat: firstTopic, quote: keyFor('om_csv')});
  assert.equal((await exportCsv(csv[1].event, csv[1].facts, {sample: true})).status, 'confirmed');
  assert.deepEqual(replies.at(-1), {chat: thread(group, 'om_csv_root').key, quote: keyFor('om_csv_root')});
  const wrongDestination = {...csv[1].event, destination: chats.get(firstTopic)};
  assert.equal(await exportCsv(wrongDestination, csv[1].facts, {sample: true}), undefined);

  ctx.im.threadChat = async () => undefined;
  const beforeUnavailable = {replies: replies.length, deliveries: messages.length};
  await receive('om_unavailable');
  assert.deepEqual({replies: replies.length, deliveries: messages.length}, beforeUnavailable);
  assert.deepEqual(marks.at(-1), ['chat-in', 'topic-unavailable']);
});
