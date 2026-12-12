// The Cloud Tasks client against a stand-in for the REST API, and the API key check. No Google needed.
import { describe, expect, it } from 'vitest';
import { queueTaskName } from '../store/ids.ts';
import { parseApiKeys } from './auth.ts';
import { EnqueueFailed, createCloudTasksQueue } from './queue.ts';

const QUEUE = 'projects/p/locations/europe-west1/queues/research';

function fakeTasksApi(statuses: number[]) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the request body is checked field by field below
  const calls: { url: string; auth: string | null; body: any }[] = [];
  const fetchFn = (async (url: string, init: RequestInit) => {
    calls.push({ url, auth: new Headers(init.headers).get('Authorization'), body: JSON.parse(String(init.body)) });
    const status = statuses.shift() ?? 200;
    return new Response(status === 200 ? '{}' : '{"error":{}}', { status });
  }) as unknown as typeof fetch;
  const queue = createCloudTasksQueue({
    queue: QUEUE,
    workerUrl: 'https://worker-123.europe-west1.run.app/run',
    invokerServiceAccount: 'tasks-invoker@p.iam.gserviceaccount.com',
    accessToken: async () => 'token-1',
    fetch: fetchFn,
  });
  return { queue, calls };
}

describe('Cloud Tasks queue', () => {
  it('sends one named task with the identity token for the worker and a 15-minute deadline', async () => {
    const { queue, calls } = fakeTasksApi([200]);
    await queue.enqueue('TASK1');
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe(`https://cloudtasks.googleapis.com/v2/${QUEUE}/tasks`);
    expect(calls[0]!.auth).toBe('Bearer token-1');
    const task = calls[0]!.body.task;
    expect(task.name).toBe(`${QUEUE}/tasks/${queueTaskName('TASK1')}`);
    expect(task.dispatchDeadline).toBe('900s');
    expect(task.httpRequest).toMatchObject({
      url: 'https://worker-123.europe-west1.run.app/run',
      httpMethod: 'POST',
      oidcToken: { serviceAccountEmail: 'tasks-invoker@p.iam.gserviceaccount.com', audience: 'https://worker-123.europe-west1.run.app' },
    });
    expect(JSON.parse(Buffer.from(task.httpRequest.body, 'base64').toString())).toEqual({ taskId: 'TASK1' });
  });

  it('counts ALREADY_EXISTS (409) as queued: a second enqueue of one task is harmless', async () => {
    const { queue, calls } = fakeTasksApi([409]);
    await queue.enqueue('TASK1');
    expect(calls).toHaveLength(1);
  });

  it('retries a server error once, then gives up; a client error is not retried', async () => {
    const ok = fakeTasksApi([503, 200]);
    await ok.queue.enqueue('T');
    expect(ok.calls).toHaveLength(2);
    const down = fakeTasksApi([500, 500]);
    await expect(down.queue.enqueue('T')).rejects.toBeInstanceOf(EnqueueFailed);
    expect(down.calls).toHaveLength(2);
    const denied = fakeTasksApi([403]);
    await expect(denied.queue.enqueue('T')).rejects.toMatchObject({ httpStatus: 403 });
    expect(denied.calls).toHaveLength(1);
  });
});

describe('API keys', () => {
  const keys = parseApiKeys(JSON.stringify({ web: 'w'.repeat(32), reviewer: 'r'.repeat(32) }));

  it('names the key that was sent, and nothing for a wrong or missing one', () => {
    expect(keys.nameOf(`Bearer ${'w'.repeat(32)}`)).toBe('web');
    expect(keys.nameOf(`bearer ${'r'.repeat(32)}`)).toBe('reviewer');
    expect(keys.nameOf(`Bearer ${'x'.repeat(32)}`)).toBeUndefined();
    expect(keys.nameOf('w'.repeat(32))).toBeUndefined();
    expect(keys.nameOf(undefined)).toBeUndefined();
  });

  it('refuses a malformed API_KEYS at start-up, without echoing it', () => {
    expect(() => parseApiKeys('not json')).toThrow('API_KEYS must be JSON');
    expect(() => parseApiKeys('{"web":"short"}')).toThrow('at least 16 characters');
    expect(() => parseApiKeys('{}')).toThrow('no key');
  });
});
