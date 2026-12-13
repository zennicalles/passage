// What both services agree on: the store's limits, and the writer's reserve, which the api must know at creation
// (it reserves the task's whole cap) and the worker must know when it runs the task.
import { Firestore } from '@google-cloud/firestore';
import { ANTHROPIC_MODEL, modelPricing, modelWorstCaseUsd } from '@research-service/providers';
import { PIPELINE_LIMITS } from '@research-service/research';
import { numberEnv } from './env.ts';
import { stdoutLogger } from './log.ts';
import { DEFAULT_STORE_CONFIG, type StoreConfig } from './store/store.ts';
import { writerReserveUsd } from './worker/run-task.ts';

/**
 * The model both services price: MODEL_ID, or Haiku 5.5. Throws (so the service does not start) for a model with no
 * prices and token bound in MODEL_PRICING, since every cap and reservation rests on them.
 */
export function modelIdFromEnv(env: Record<string, string | undefined> = process.env): string {
  const model = env.MODEL_ID || ANTHROPIC_MODEL;
  modelPricing(model);
  return model;
}

/**
 * FOLLOW_UP_ARM: the one switch for named-study search, on (the default) or off, the before and after the README
 * measures. Anything else refuses to start the worker, as every other setting here does.
 */
export function followUpArmFromEnv(env: Record<string, string | undefined> = process.env): 'on' | 'off' {
  const raw = env.FOLLOW_UP_ARM;
  if (raw === undefined || raw === '') return 'on';
  if (raw !== 'on' && raw !== 'off') throw new Error('FOLLOW_UP_ARM must be on or off');
  return raw;
}

export function storeConfigFromEnv(): StoreConfig {
  const pricing = modelPricing(modelIdFromEnv());
  return {
    ...DEFAULT_STORE_CONFIG,
    taskCapUsd: numberEnv('TASK_CAP_USD', DEFAULT_STORE_CONFIG.taskCapUsd),
    dailyCapUsd: numberEnv('DAILY_CAP_USD', DEFAULT_STORE_CONFIG.dailyCapUsd),
    leaseMs: numberEnv('LEASE_MS', DEFAULT_STORE_CONFIG.leaseMs),
    log: stdoutLogger,
    writerReserveUsd: writerReserveUsd({ worstCaseUsd: (request) => modelWorstCaseUsd(pricing, request) }, PIPELINE_LIMITS),
  };
}

export function firestoreFromEnv(): Firestore {
  return new Firestore({ ...(process.env.GOOGLE_CLOUD_PROJECT ? { projectId: process.env.GOOGLE_CLOUD_PROJECT } : {}), ignoreUndefinedProperties: true });
}
