// The public API service (Cloud Run `api`).
import { parseApiKeys } from './http/auth.ts';
import { createApiApp } from './http/api-app.ts';
import { createCloudTasksQueue } from './http/queue.ts';
import { firestoreFromEnv, storeConfigFromEnv } from './config.ts';
import { required } from './env.ts';
import { stdoutLogger } from './log.ts';
import { listen } from './serve.ts';
import { createStore } from './store/store.ts';

const db = firestoreFromEnv();
const app = createApiApp({
  store: createStore(db, storeConfigFromEnv()),
  queue: createCloudTasksQueue({ queue: required('TASKS_QUEUE'), workerUrl: required('WORKER_URL'), invokerServiceAccount: required('TASKS_INVOKER_SA') }),
  apiKeys: parseApiKeys(required('API_KEYS')),
  allowSimulatedFailures: process.env.ALLOW_SIMULATED_FAILURES === 'true',
  log: stdoutLogger,
  deepCheck: async () => void (await db.collection('budgets').limit(1).get()),
});
listen(app, 'api');
