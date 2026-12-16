import test from 'node:test';
import assert from 'node:assert/strict';
import { requestWorker } from '../src/lab/worker-rpc.js';

async function fixture(
  run: (
    client: EventTarget,
    worker: ServiceWorker,
    requests: Record<string, unknown>[],
    reply: (
      request: Record<string, unknown>,
      data: Record<string, unknown>,
      source?: ServiceWorker,
    ) => void,
  ) => Promise<void>,
) {
  const descriptor = Object.getOwnPropertyDescriptor(navigator, 'serviceWorker');
  const client = new EventTarget();
  const requests: Record<string, unknown>[] = [];
  const worker = {
    postMessage(message: Record<string, unknown>, transfer?: unknown) {
      assert.equal(transfer, undefined, 'No transferred MessagePort is needed.');
      requests.push(message);
    },
  } as unknown as ServiceWorker;
  Object.defineProperty(navigator, 'serviceWorker', { value: client, configurable: true });
  function reply(request: Record<string, unknown>, data: Record<string, unknown>, source = worker) {
    const event = new Event('message');
    Object.defineProperties(event, {
      data: { value: { ...data, request_id: request.request_id } },
      source: { value: source },
    });
    client.dispatchEvent(event);
  }
  try {
    await run(client, worker, requests, reply);
  } finally {
    if (descriptor) Object.defineProperty(navigator, 'serviceWorker', descriptor);
    else Reflect.deleteProperty(navigator, 'serviceWorker');
  }
}

test('worker replies correlate to the exact requester without transferred ports', async () => {
  await fixture(async (_client, worker, requests, reply) => {
    const pending = requestWorker(worker, { type: 'protected-pages:status' }, 100);
    assert.match(String(requests[0].request_id), /^[a-f0-9-]{36}$/);
    let settled = false;
    void pending.then(() => {
      settled = true;
    });
    reply({ request_id: 'unrelated-request' }, { unlocked: true });
    reply(requests[0], { unlocked: true }, {} as ServiceWorker);
    await Promise.resolve();
    assert.equal(settled, false);
    reply(requests[0], { unlocked: true });
    assert.equal((await pending).unlocked, true);
  });
});

test('concurrent requests cannot consume another challenge or status response', async () => {
  await fixture(async (_client, worker, requests, reply) => {
    const first = requestWorker(worker, { type: 'protected-pages:status' }, 100);
    const second = requestWorker(worker, { type: 'protected-pages:export-challenge' }, 100);
    assert.notEqual(requests[0].request_id, requests[1].request_id);
    reply(requests[1], { challenge: 'second' });
    reply(requests[0], { unlocked: false });
    assert.equal((await first).unlocked, false);
    assert.equal((await second).challenge, 'second');
  });
});

test('rejection and timeout fail closed rather than leaving a pending sign-in', async () => {
  await fixture(async (_client, worker, requests, reply) => {
    const rejected = requestWorker(worker, { type: 'protected-pages:unlock' }, 100);
    reply(requests[0], { error: 'Check your username and password.' });
    await assert.rejects(rejected, /username and password/);
    await assert.rejects(
      requestWorker(worker, { type: 'protected-pages:status' }, 2),
      /Reset sign-in/,
    );
  });
});

test('a stopped worker rejects immediately and removes its response listener', async () => {
  await fixture(async (client, worker) => {
    let removed = 0;
    const remove = client.removeEventListener.bind(client);
    client.removeEventListener = (...args) => {
      removed++;
      remove(...args);
    };
    worker.postMessage = () => {
      throw Error('Worker was replaced');
    };
    await assert.rejects(
      requestWorker(worker, { type: 'protected-pages:status' }, 100),
      /replaced/,
    );
    assert.equal(removed, 1);
  });
});
