// The public API. Every route but /health needs `Authorization: Bearer <key>`. POST /tasks only writes the task and
// queues it: the research runs in the worker, so the request returns at once.
import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { routePath } from 'hono/route';
import { CreateTaskRequest, ListTasksQuery, type ErrorBody, type ErrorCode } from '@research-service/shared';
import { addHealth } from '../health.ts';
import { describeBug, errorName, type Logger } from '../log.ts';
import type { Store } from '../store/store.ts';
import { EnqueueFailed, type TaskQueue } from './queue.ts';
import type { ApiKeys } from './auth.ts';

export interface ApiDeps {
  store: Store;
  queue: TaskQueue;
  apiKeys: ApiKeys;
  /** ALLOW_SIMULATED_FAILURES=true: options.simulateFailure is honoured; otherwise it is refused with 400. */
  allowSimulatedFailures: boolean;
  log: Logger;
  /** For /health?deep=1: one cheap Firestore read. */
  deepCheck?: () => Promise<void>;
}

type Vars = { Variables: { keyName: string; clientId: string } };

const MAX_BODY_BYTES = 16_384;
const OPAQUE = /^[A-Za-z0-9._:-]{1,128}$/;

const NOT_STARTED = 'The task could not be queued, so it was not started and nothing was spent. Send the request again. An Idempotency-Key header makes a resend safe: the same key returns the same task.';

function fail(c: Context, status: 400 | 401 | 404 | 409 | 429 | 500 | 503, code: ErrorCode, message: string, retryAfterSeconds?: number) {
  if (retryAfterSeconds) c.header('Retry-After', String(retryAfterSeconds));
  const body: ErrorBody = { error: { code, message, ...(retryAfterSeconds ? { retryAfterSeconds } : {}) } };
  return c.json(body, status);
}

/** True when If-None-Match names this ETag (a list, weak or strong, or *). */
function notModified(ifNoneMatch: string | undefined, etag: string): boolean {
  if (!ifNoneMatch) return false;
  return ifNoneMatch.split(',').some((t) => {
    const tag = t.trim().replace(/^W\//, '');
    return tag === '*' || tag === etag;
  });
}

export function createApiApp(deps: ApiDeps): Hono<Vars> {
  const { store, queue, log } = deps;
  const app = new Hono<Vars>();

  app.use(async (c, next) => {
    const started = Date.now();
    await next();
    // The route pattern, never the raw path or query (a path holds a task id; that is fine, but a query may not be).
    log('INFO', 'request', { method: c.req.method, route: routePath(c, -1), status: c.res.status, ms: Date.now() - started, key: c.get('keyName') });
  });

  addHealth(app, deps.deepCheck);

  app.use('/tasks/*', auth);
  app.use('/tasks', auth);
  async function auth(c: Context<Vars>, next: () => Promise<void>) {
    const keyName = deps.apiKeys.nameOf(c.req.header('Authorization'));
    if (!keyName) return fail(c, 401, 'unauthorized', 'Send a valid API key as "Authorization: Bearer <key>".');
    const browser = c.req.header('X-Client-Id');
    if (browser !== undefined && !OPAQUE.test(browser)) return fail(c, 400, 'validation_failed', 'X-Client-Id must be 1-128 letters, digits or ._:-');
    c.set('keyName', keyName);
    // Tasks belong to a key and, for the web app, to one browser: that is what scopes the paged list and the
    // running-task limit. A plain curl without X-Client-Id is the key's own client.
    c.set('clientId', `${keyName}:${browser ?? '-'}`);
    await next();
  }

  // Counts the bytes as they arrive, so a chunked body with no Content-Length is cut off at the limit too.
  const tooLarge = bodyLimit({ maxSize: MAX_BODY_BYTES, onError: (c) => fail(c, 400, 'validation_failed', 'The request body is too large.') });
  app.post('/tasks', tooLarge, async (c) => {
    let json: unknown;
    try {
      json = await c.req.json();
    } catch {
      return fail(c, 400, 'validation_failed', 'The body must be JSON: {"question": "..."}');
    }
    const parsed = CreateTaskRequest.safeParse(json);
    if (!parsed.success) {
      const issue = parsed.error.issues[0]!;
      const where = issue.path.length ? `${issue.path.join('.')}: ` : '';
      return fail(c, 400, 'validation_failed', `${where}${issue.message}`);
    }
    // The key is optional, as the plain request the brief describes has none, and recommended: with it a resend after
    // a lost response or a 503 returns the same task instead of making a second one.
    const idempotencyKey = c.req.header('Idempotency-Key');
    if (idempotencyKey !== undefined && !OPAQUE.test(idempotencyKey)) return fail(c, 400, 'validation_failed', 'Idempotency-Key must be 1-128 letters, digits or ._:- (a UUID works).');
    if (parsed.data.options?.simulateFailure && !deps.allowSimulatedFailures) {
      return fail(c, 400, 'simulation_disabled', 'Simulated failures are turned off on this server.');
    }

    const outcome = await store.createTask({
      clientId: c.get('clientId'),
      ...(idempotencyKey ? { idempotencyKey } : {}),
      question: parsed.data.question,
      ...(parsed.data.options ? { options: parsed.data.options } : {}),
    });
    switch (outcome.kind) {
      case 'idempotency_conflict':
        return fail(c, 409, 'idempotency_conflict', 'This Idempotency-Key was already used with a different question or options.');
      case 'daily_cap_reached':
        return fail(c, 429, 'daily_cap_reached', "Today's research budget is used up. New tasks open again after midnight UTC.", outcome.retryAfterSeconds);
      case 'too_many_running':
        return fail(c, 429, 'too_many_running', 'You already have tasks running. Wait for one to finish, then try again.', 30);
      case 'created':
      case 'existing': {
        // A replay of a task that never started is queued again: the first enqueue may have failed. Cloud Tasks
        // refuses a second message with the same name, so this never runs a task twice.
        if (outcome.task.status === 'queued') {
          try {
            await queue.enqueue(outcome.task.id);
          } catch (error) {
            log('ERROR', 'enqueue failed', { taskId: outcome.task.id, error: errorName(error), httpStatus: error instanceof EnqueueFailed ? error.httpStatus : undefined });
            // With a key, the same request again finds this task and queues it.
            if (idempotencyKey) return fail(c, 503, 'enqueue_failed', 'The task was saved but could not be queued. Send the same request again with the same Idempotency-Key, and that task is queued.', 5);
            // Without one, a resend would be a new task: this one is failed now, so nothing holds the day's budget.
            // If a worker already has it, the enqueue got through after all, and the task is answered as created.
            if (await store.failUnqueued(outcome.task.id)) {
              c.header('Retry-After', '5');
              const body: ErrorBody = {
                error: { code: 'enqueue_failed', message: NOT_STARTED, retryAfterSeconds: 5, taskId: outcome.task.id },
              };
              return c.json(body, 503);
            }
          }
        }
        c.header('Location', `/tasks/${outcome.task.id}`);
        return c.json({ task: outcome.task }, outcome.kind === 'created' ? 202 : 200);
      }
    }
  });

  app.get('/tasks/:id', async (c) => {
    const id = c.req.param('id');
    if (!OPAQUE.test(id)) return fail(c, 404, 'not_found', 'No task with this id.');
    const view = await store.getTask(id);
    if (!view) return fail(c, 404, 'not_found', 'No task with this id.');
    const etag = `"${view.version}"`;
    c.header('ETag', etag);
    c.header('Cache-Control', 'no-store');
    if (notModified(c.req.header('If-None-Match'), etag)) return c.body(null, 304);
    return c.json(view);
  });

  app.get('/tasks', async (c) => {
    const parsed = ListTasksQuery.safeParse(c.req.query());
    if (!parsed.success) return fail(c, 400, 'validation_failed', `${parsed.error.issues[0]!.path.join('.')}: ${parsed.error.issues[0]!.message}`);
    c.header('Cache-Control', 'no-store');
    // ?ids= is not scoped: a task id is its own permission (shared links, the examples shelf). The page is.
    if (parsed.data.ids) return c.json({ tasks: await store.getTasksByIds(parsed.data.ids.filter((id) => OPAQUE.test(id))) });
    try {
      return c.json(await store.listTasks(c.get('clientId'), parsed.data.limit, parsed.data.cursor));
    } catch (error) {
      if (parsed.data.cursor) return fail(c, 400, 'validation_failed', 'cursor: not a cursor this server gave out');
      throw error;
    }
  });

  app.notFound((c) => fail(c, 404, 'not_found', 'No such route.'));
  app.onError((error, c) => {
    log('ERROR', 'unhandled', { route: routePath(c, -1), ...describeBug(error) });
    return fail(c, 500, 'internal', 'Something went wrong on our side. Try again.');
  });
  return app;
}
