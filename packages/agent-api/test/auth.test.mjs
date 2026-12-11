import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import fs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { before, mock, test } from 'node:test';
import azureFunctions from '@azure/functions';
import { HumanMessage } from '@langchain/core/messages';
import { FileSystemChatMessageHistory } from '../dist/src/fs-history.js';

const { app, HttpRequest, InvocationContext } = azureFunctions;
const handlers = new Map();
const context = new InvocationContext();
const existingPrincipal = { userId: 'existing-demo-identity', userRoles: ['authenticated'] };
const existingId = '457519c3cb1355b60c70b4f84bf3a123';
const sessionId = 'test-session';

before(async () => {
  const registration = mock.method(app, 'http', (name, { handler }) => handlers.set(name, handler));
  try {
    await import('../dist/src/functions/me-get.js');
    await import('../dist/src/functions/chats-get.js');
    await import('../dist/src/functions/chats-delete.js');
    await import('../dist/src/functions/chats-post.js');
  } finally {
    registration.mock.restore();
  }
});

function principalHeader(principal) {
  return Buffer.from(JSON.stringify(principal)).toString('base64');
}

function invoke(name, { method = 'GET', route, principal, session, body }) {
  const request = new HttpRequest({
    method,
    url: `http://localhost/api/${route}`,
    params: session ? { sessionId: session } : undefined,
    headers: principal ? { 'x-ms-client-principal': principalHeader(principal) } : undefined,
    body: body === undefined ? undefined : { string: JSON.stringify(body) },
  });
  return handlers.get(name)(request, context);
}

test('profile and chat handlers require a signed-in principal', async () => {
  const missingBody = new HttpRequest({ method: 'POST', url: 'http://localhost/api/chats/stream' });
  const malformedPrincipal = new HttpRequest({
    method: 'GET',
    url: 'http://localhost/api/me',
    headers: { 'x-ms-client-principal': Buffer.from('not JSON').toString('base64') },
  });
  const responses = await Promise.all([
    invoke('me-get', { route: 'me' }),
    handlers.get('me-get')(malformedPrincipal, context),
    invoke('me-get', { route: 'me', principal: { userId: 'guest', userRoles: ['anonymous'] } }),
    invoke('me-get', { route: 'me', principal: { userId: 123, userRoles: ['authenticated'] } }),
    invoke('chats-get', { route: 'chats?userId=legacy-id' }),
    invoke('chats-delete', { method: 'DELETE', route: 'chats/test-session?userId=legacy-id', session: sessionId }),
    invoke('chats-post', {
      method: 'POST',
      route: 'chats/stream',
      body: { messages: [], context: { userId: 'legacy-id' } },
    }),
    handlers.get('chats-post')(missingBody, context),
  ]);
  assert.deepEqual(
    responses.map(({ status }) => status),
    [401, 401, 401, 401, 401, 401, 401, 401],
  );
});

test('signed-in requests use their existing storage ID rather than a client-supplied ID', async (t) => {
  const directory = await fs.mkdtemp(path.join(tmpdir(), 'agent-api-auth-'));
  const previousDirectory = process.cwd();
  const cosmosEndpoint = process.env.AZURE_COSMOSDB_NOSQL_ENDPOINT;
  t.after(async () => {
    process.chdir(previousDirectory);
    if (cosmosEndpoint !== undefined) {
      process.env.AZURE_COSMOSDB_NOSQL_ENDPOINT = cosmosEndpoint;
    }

    await fs.rm(directory, { recursive: true });
  });
  process.chdir(directory);
  delete process.env.AZURE_COSMOSDB_NOSQL_ENDPOINT;

  const history = new FileSystemChatMessageHistory({ sessionId, userId: existingId });
  const otherHistory = new FileSystemChatMessageHistory({ sessionId, userId: 'legacy-id' });
  await history.addMessage(new HumanMessage('existing conversation'));
  await otherHistory.addMessage(new HumanMessage('other conversation'));

  const chat = { route: 'chats/test-session?userId=legacy-id', principal: existingPrincipal, session: sessionId };
  const messages = await invoke('chats-get', chat);
  assert.deepEqual(messages.jsonBody, [{ role: 'user', content: 'existing conversation' }]);

  const profile = await invoke('me-get', { route: 'me', principal: existingPrincipal });
  assert.equal(profile.jsonBody.id, existingId);

  const invalidChat = await invoke('chats-post', {
    method: 'POST',
    route: 'chats/stream',
    principal: existingPrincipal,
    body: { messages: [] },
  });
  assert.equal(invalidChat.status, 400);

  const deleted = await invoke('chats-delete', { ...chat, method: 'DELETE' });
  assert.equal(deleted.status, 204);
  assert.deepEqual(await history.getMessages(), []);
  const otherMessages = await otherHistory.getMessages();
  assert.equal(otherMessages[0].content, 'other conversation');
});
