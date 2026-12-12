// The whole backend in one process, for running on one machine without Google Cloud: the api, an in-process queue
// in place of Cloud Tasks, and the worker, on the Firestore emulator (FIRESTORE_EMULATOR_HOST). Valyu and the model
// are the real ones, so a task costs what it costs in the cloud. Start it with `pnpm dev:backend`.
import { parseApiKeys } from './http/auth.ts';
import { createApiApp } from './http/api-app.ts';
import { createInProcessQueue } from './http/queue.ts';
import { firestoreFromEnv, storeConfigFromEnv } from './config.ts';
import { required } from './env.ts';
import { errorName, stdoutLogger } from './log.ts';
import { listen } from './serve.ts';
import { createStore } from './store/store.ts';
import { workerDepsFromEnv } from './wiring.ts';
import { runTask } from './worker/run-task.ts';

required('FIRESTORE_EMULATOR_HOST');
const shutdown = new AbortController();
process.once('SIGTERM', () => shutdown.abort());
process.once('SIGINT', () => shutdown.abort());

const db = firestoreFromEnv();
const storeConfig = storeConfigFromEnv();
const store = createStore(db, storeConfig);
const worker = workerDepsFromEnv(db, store, storeConfig, shutdown.signal);
const queue = createInProcessQueue((taskId) => runTask(worker, taskId), {
  onError: (error) => stdoutLogger('ERROR', 'run: crashed', { error: errorName(error) }),
});
const app = createApiApp({
  store,
  queue,
  apiKeys: parseApiKeys(required('API_KEYS')),
  allowSimulatedFailures: process.env.ALLOW_SIMULATED_FAILURES === 'true',
  log: stdoutLogger,
  deepCheck: async () => void (await db.collection('budgets').limit(1).get()),
});
listen(app, 'local backend');
