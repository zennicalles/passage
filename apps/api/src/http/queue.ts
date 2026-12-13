// How the api hands a task to the worker. In the cloud: a Cloud Tasks message, named after the task, which stops most
// double sends (ALREADY_EXISTS counts as success). The design does not rely on it: the worker's lease and generation
// make a second delivery harmless whenever it comes. Locally and in tests:
// an in-process queue with the same retry rule, so the whole flow runs without Google.
import { queueTaskName } from '../store/ids.ts';
import type { RunAnswer } from '../worker/run-task.ts';

export interface TaskQueue {
  /** Resolves once the message is safely queued; throws if it may not be. Safe to call twice for one task. */
  enqueue(taskId: string): Promise<void>;
}

export class EnqueueFailed extends Error {
  override readonly name = 'EnqueueFailed';
  readonly httpStatus: number | undefined;
  constructor(httpStatus: number | undefined) {
    super(`enqueue failed${httpStatus ? ` (HTTP ${httpStatus})` : ''}`);
    this.httpStatus = httpStatus;
  }
}

export interface CloudTasksConfig {
  /** projects/{p}/locations/{l}/queues/{q} */
  queue: string;
  /** The worker's run URL, e.g. https://worker-123.europe-west1.run.app/run */
  workerUrl: string;
  /** The service account whose identity token the queue sends to the worker. */
  invokerServiceAccount: string;
  /** An OAuth access token for the Cloud Tasks API. Default: the metadata server's, for the api's own identity. */
  accessToken?: () => Promise<string>;
  fetch?: typeof fetch;
  endpoint?: string;
  timeoutMs?: number;
}

const METADATA_TOKEN_URL = 'http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token';

/** The api's access token from Cloud Run's metadata server, reused until a minute before it expires. */
export function metadataAccessToken(fetchFn: typeof fetch = fetch): () => Promise<string> {
  let cached: { token: string; expiresAtMs: number } | undefined;
  return async () => {
    if (cached && Date.now() < cached.expiresAtMs) return cached.token;
    const res = await fetchFn(METADATA_TOKEN_URL, { headers: { 'Metadata-Flavor': 'Google' }, signal: AbortSignal.timeout(5_000) });
    if (!res.ok) throw new EnqueueFailed(res.status);
    const body = (await res.json()) as { access_token: string; expires_in: number };
    cached = { token: body.access_token, expiresAtMs: Date.now() + (body.expires_in - 60) * 1000 };
    return cached.token;
  };
}

/**
 * Cloud Tasks through its REST API: a few lines of fetch instead of the gRPC client library. One quick retry on a
 * server or network error, since enqueueing is free; then the caller answers 503 and the client resends.
 */
export function createCloudTasksQueue(config: CloudTasksConfig): TaskQueue {
  const fetchFn = config.fetch ?? fetch;
  const token = config.accessToken ?? metadataAccessToken(fetchFn);
  const endpoint = config.endpoint ?? 'https://cloudtasks.googleapis.com';
  const audience = new URL(config.workerUrl).origin;

  async function once(taskId: string): Promise<'ok' | 'retry'> {
    const body = {
      task: {
        name: `${config.queue}/tasks/${queueTaskName(taskId)}`,
        // One delivery may take up to the worker's 15-minute request limit (a task's own worker time is capped at
        // 8 minutes, summed across deliveries); Cloud Tasks waits that long before it counts the delivery as failed.
        dispatchDeadline: '900s',
        httpRequest: {
          url: config.workerUrl,
          httpMethod: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: Buffer.from(JSON.stringify({ taskId })).toString('base64'),
          oidcToken: { serviceAccountEmail: config.invokerServiceAccount, audience },
        },
      },
    };
    let res: Response;
    try {
      res = await fetchFn(`${endpoint}/v2/${config.queue}/tasks`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${await token()}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(config.timeoutMs ?? 10_000),
      });
    } catch {
      return 'retry';
    }
    // 409 ALREADY_EXISTS: this task was queued before. The worker's lease makes a second delivery harmless anyway.
    if (res.ok || res.status === 409) return 'ok';
    if (res.status >= 500 || res.status === 429) return 'retry';
    throw new EnqueueFailed(res.status);
  }

  return {
    async enqueue(taskId) {
      if ((await once(taskId)) === 'ok') return;
      if ((await once(taskId)) === 'ok') return;
      throw new EnqueueFailed(undefined);
    },
  };
}

/**
 * The local queue: runs each task in this process, retrying a 503 the way Cloud Tasks would (after Retry-After,
 * at most `maxAttempts` deliveries). Like Cloud Tasks, a task already waiting is not queued twice.
 */
export function createInProcessQueue(run: (taskId: string) => Promise<RunAnswer>, opts: { maxAttempts?: number; maxWaitMs?: number; onError?: (e: unknown) => void } = {}): TaskQueue & { idle(): Promise<void> } {
  const active = new Map<string, Promise<void>>();
  const maxAttempts = opts.maxAttempts ?? 10;
  async function deliver(taskId: string) {
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      let answer: RunAnswer | undefined;
      try {
        answer = await run(taskId);
      } catch (error) {
        opts.onError?.(error);
      }
      if (answer?.status === 200) return;
      const waitMs = Math.min((answer?.status === 503 ? answer.retryAfterSeconds : 10) * 1000, opts.maxWaitMs ?? 5_000);
      await new Promise((r) => setTimeout(r, waitMs));
    }
  }
  return {
    async enqueue(taskId) {
      if (active.has(taskId)) return;
      const delivery = deliver(taskId).finally(() => active.delete(taskId));
      active.set(taskId, delivery);
    },
    async idle() {
      while (active.size > 0) await Promise.all(active.values());
    },
  };
}
