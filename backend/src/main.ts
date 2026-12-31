import { ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import helmet from 'helmet';
import type { NextFunction, Request, Response } from 'express';
import { mkdirSync } from 'node:fs';
import { AppModule } from './app.module.js';
import { EVIDENCE_PRIVATE_DIR, UPLOADS_DIR } from './uploads.js';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  const isProduction = process.env.NODE_ENV === 'production';

  // Hide the framework fingerprint.
  app.disable('x-powered-by');

  // Behind a TLS-terminating proxy (nginx, ALB, …) so req.secure and the
  // throttler see the real client, not the proxy.
  app.set('trust proxy', 1);

  // Security headers on every response. CSP is disabled on purpose: the API
  // returns JSON and the only HTML is the dev-only Swagger UI, which relies on
  // inline scripts. HSTS, nosniff, frameguard and referrer policy stay on.
  app.use(
    helmet({
      contentSecurityPolicy: false,
      crossOriginResourcePolicy: { policy: 'cross-origin' },
      hsts: isProduction ? { maxAge: 31_536_000, includeSubDomains: true } : false,
    }),
  );

  // HTTPS only in production (dev runs plain http on localhost).
  if (isProduction) {
    app.use((request: Request, response: Response, next: NextFunction) => {
      const forwarded = request.headers['x-forwarded-proto'];
      if (request.secure || forwarded === 'https') return next();
      return response.redirect(308, `https://${request.headers.host ?? ''}${request.originalUrl}`);
    });
  }

  app.setGlobalPrefix('api/v1');

  // Uploaded service images (see services controller) are served outside the
  // API prefix: http://localhost:3001/uploads/<file>.
  mkdirSync(UPLOADS_DIR, { recursive: true });
  mkdirSync(EVIDENCE_PRIVATE_DIR, { recursive: true });
  // Private payment evidence must only be served through authenticated
  // owner/admin endpoints, never through the public /uploads static route.
  app.use('/uploads/private-evidence', (_request: Request, response: Response) => {
    response.status(404).end();
  });
  app.useStaticAssets(UPLOADS_DIR, { prefix: '/uploads', maxAge: '1d' });
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );

  // Explicit origin whitelist (CORS_ORIGINS, comma-separated). Credentials are
  // allowed, so "*" is rejected instead of silently failing in the browser.
  const corsOrigins = (process.env.CORS_ORIGINS ?? 'http://localhost:3000')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);
  if (corsOrigins.includes('*')) {
    throw new Error('CORS_ORIGINS must list explicit origins when credentials are enabled.');
  }
  app.enableCors({
    origin: corsOrigins,
    credentials: true,
    methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'Idempotency-Key'],
    maxAge: 600,
  });

  // Swagger is a development tool: it enumerates the whole API surface, so it
  // must not be exposed in production.
  if (!isProduction) {
    const swaggerConfig = new DocumentBuilder()
      .setTitle('WAFA API')
      .setDescription(
        'Multi-business loyalty platform. Coins are business-specific and never convertible to cash.',
      )
      .setVersion('0.1.0')
      .addBearerAuth()
      .build();
    SwaggerModule.setup('docs', app, SwaggerModule.createDocument(app, swaggerConfig));
  }

  app.enableShutdownHooks();

  const port = Number(process.env.PORT ?? 3001);
  await app.listen(port);
}

await bootstrap();
