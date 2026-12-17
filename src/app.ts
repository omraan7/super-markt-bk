import express, { type Express } from 'express';
import cors from 'cors';
import * as helmetModule from 'helmet';
import swaggerUi from 'swagger-ui-express';
import { buildOpenApiSpec } from './lib/swagger/openapi.js';
import type { DependencyContainer } from 'tsyringe';
import { env } from './lib/config/env.js';
import { notFoundHandler, globalErrorHandler } from './lib/error/globalError.js';
import { rateLimiters } from './lib/middleware/rateLimit.js';
import { createAuthRouter } from './app/auth/router.js';
import { createCategoryRouter } from './app/category/router.js';
import { createProductRouter } from './app/product/router.js';
import { createInventoryRouter } from './app/inventory/router.js';
import { createStoreRouter } from './app/store/router.js';

const helmet = (helmetModule.default ?? helmetModule) as unknown as typeof helmetModule.default;
export function createApp(container: DependencyContainer): Express {
  const app = express();

  // Only trust X-Forwarded-For when running behind a known reverse proxy.
  if (env.TRUST_PROXY_HOPS > 0) {
    app.set('trust proxy', env.TRUST_PROXY_HOPS);
  }

  // API docs: served before the global helmet because Swagger UI needs a relaxed CSP.
  const openApiSpec = buildOpenApiSpec();
  app.get('/docs/openapi.json', (_req, res) => {
    res.json(openApiSpec);
  });
  app.use(
    '/docs',
    helmet({ contentSecurityPolicy: false }),
    swaggerUi.serve,
    swaggerUi.setup(openApiSpec, { customSiteTitle: 'Supermarket API' }),
  );

  app.use(helmet());
  app.use(
    cors({
      origin: env.FRONTEND_URL,
      credentials: true, // allow the login cookie on cross-origin calls (only the origins above)
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
      allowedHeaders: ['Content-Type', 'Authorization', 'X-Auth-Mode'],
    }),
  );
  app.use(express.json({ limit: '100kb' }));

  app.get('/health', (_req, res) => {
    res.json({ status: 'ok' });
  });

  const api = express.Router();
  api.use(rateLimiters.general);

  api.use(createAuthRouter(container));
  api.use(createCategoryRouter(container));
  api.use(createProductRouter(container));
  api.use(createInventoryRouter(container));
  api.use(createStoreRouter(container));

  app.use('/api/v1', api);

  app.use(notFoundHandler);
  app.use(globalErrorHandler);

  return app;
}
