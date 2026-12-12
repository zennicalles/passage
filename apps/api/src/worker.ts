// The private worker service: POST /run from Cloud Tasks only. The run route arrives in the next commit;
// this build serves /health for a first deploy.
import { Hono } from 'hono';
import { addHealth } from './health.ts';
import { listen } from './serve.ts';

const app = new Hono();
addHealth(app);
listen(app, 'worker');
