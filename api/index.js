// Vercel entry point. Vercel runs `npm run build` first (prisma generate + tsc -> dist/),
// then every request is rewritten to this function (see vercel.json).
import 'reflect-metadata';
import { buildContainer } from '../dist/lib/di/container.js';
import { createApp } from '../dist/app.js';

// Created once per warm serverless instance and reused for the following requests.
const app = createApp(buildContainer());

export default app;
