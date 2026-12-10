import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { AIMessage, HumanMessage } from '@langchain/core/messages';

const require = createRequire(import.meta.url);
const historyModule = require.resolve('../dist/src/fs-history.js');

function loadHistoryClass() {
  delete require.cache[historyModule];
  const { FileSystemChatMessageHistory } = require(historyModule);
  return FileSystemChatMessageHistory;
}

async function createFixture(t) {
  const directory = await mkdtemp(path.join(tmpdir(), 'agent-api-history-'));
  t.after(async () => rm(directory, { recursive: true }));
  const filePath = path.join(directory, 'history.json');

  let History = loadHistoryClass();
  return {
    filePath,
    create(userId, sessionId) {
      return new History({ userId, sessionId, filePath });
    },
    reload() {
      History = loadHistoryClass();
    },
  };
}

test('a missing history file initializes a prototype-free user index', async (t) => {
  const fixture = await createFixture(t);
  const history = fixture.create('ordinary', 'session');
  const store = await history.loadStore();
  assert.equal(Object.getPrototypeOf(store), null);
});

test('both first-write paths persist literal session IDs without mixing users', async (t) => {
  const fixture = await createFixture(t);
  const sessionId = '__proto__';
  const messageFirst = fixture.create('message-user', sessionId);
  const contextFirst = fixture.create('context-user', sessionId);

  await messageFirst.addMessage(new HumanMessage('question'));
  await messageFirst.setContext({ title: 'first title', previous: true });
  await messageFirst.addMessage(new AIMessage('reply'));
  assert.deepEqual(await messageFirst.getContext(), { title: 'first title', previous: true });
  await messageFirst.setContext({ title: 'updated title' });
  await contextFirst.setContext({ title: 'second title' });
  await contextFirst.addMessage(new HumanMessage('other question'));

  assert.deepEqual(await fixture.create('absent', sessionId).getMessages(), []);
  fixture.reload();
  const first = fixture.create('message-user', sessionId);
  const second = fixture.create('context-user', sessionId);
  const firstMessages = await first.getMessages();
  const secondMessages = await second.getMessages();
  assert.deepEqual(
    firstMessages.map((message) => message.content),
    ['question', 'reply'],
  );
  assert.deepEqual(await first.getAllSessions(), [{ id: sessionId, context: { title: 'updated title' } }]);
  assert.deepEqual(
    secondMessages.map((message) => message.content),
    ['other question'],
  );
  assert.deepEqual(await second.getContext(), { title: 'second title' });

  await first.clear();
  assert.deepEqual(await first.getAllSessions(), []);
  assert.deepEqual(await second.getAllSessions(), [{ id: sessionId, context: { title: 'second title' } }]);
});

test('existing JSON hydrates both indexes and retains literal IDs and context', async (t) => {
  const fixture = await createFixture(t);
  const ids = ['__proto__', 'constructor', 'toString'];
  const existingUser = Object.fromEntries(ids.map((id) => [id, { messages: [], context: { title: id } }]));
  const context = { ['__proto__']: { title: 'literal' }, constructor: 'literal' };
  const otherSession = { messages: [], context };
  await writeFile(
    fixture.filePath,
    JSON.stringify({ ['__proto__']: existingUser, constructor: { toString: otherSession } }),
  );

  const history = fixture.create('__proto__', 'constructor');
  const store = await history.loadStore();
  assert.equal(Object.getPrototypeOf(store), null);
  for (const sessions of Object.values(store)) {
    assert.equal(Object.getPrototypeOf(sessions), null);
  }

  assert.deepEqual(
    await history.getAllSessions(),
    ids.map((id) => ({ id, context: { title: id } })),
  );
  const other = fixture.create('constructor', 'toString');
  assert.deepEqual(await other.getContext(), context);
  await history.clearAllSessions();
  fixture.reload();
  assert.deepEqual(await fixture.create('__proto__', 'constructor').getAllSessions(), []);
  assert.deepEqual(await fixture.create('constructor', 'toString').getContext(), context);
});
