import { Logger, ValidationPipe } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { NestFactory } from "@nestjs/core";
import { DocumentBuilder, SwaggerModule } from "@nestjs/swagger";
import cookieParser from "cookie-parser";
import express from "express";
import { createRequire } from "node:module";
import type { HelmetOptions } from "helmet";
import { AppModule } from "./app.module.js";
import type { AppConfig } from "./config/app.config.js";

const require = createRequire(import.meta.url);

const helmet = require("helmet") as (
  options?: HelmetOptions,
) => express.RequestHandler;

async function bootstrap(): Promise<void> {
  const logger = new Logger("Bootstrap");
  const app = await NestFactory.create(AppModule, {
    logger: ["error", "warn", "log"],
    bodyParser: false,
  });

  const configService = app.get(ConfigService);
  const appConfig = configService.getOrThrow<AppConfig>("app");

  if (appConfig.usingEphemeralJwtSecrets) {
    logger.warn(
      "JWT secrets are not set in environment; using ephemeral random secrets for this process.",
    );
  }

  const httpAdapter = app.getHttpAdapter();
  const expressApp = httpAdapter.getInstance() as express.Express;
  expressApp.disable("x-powered-by");
  if (appConfig.trustProxy) {
    expressApp.set("trust proxy", appConfig.trustProxy);
  }

  // Enforce strict request body size cap (returns 413 on oversized payloads).
  app.use(express.json({ limit: appConfig.ingestMaxBodyBytes }));
  app.use(express.urlencoded({ extended: false, limit: "64kb" }));

  app.setGlobalPrefix("api/v1", {
    exclude: [
      "health",
      "health/live",
      "health/ready",
      "auth/callback",
      "auth/callback/",
    ],
  });

  app.use(
    helmet({
      crossOriginEmbedderPolicy: false,
      contentSecurityPolicy: appConfig.swaggerEnabled
        ? false
        : {
            directives: {
              defaultSrc: ["'none'"],
              frameAncestors: ["'none'"],
            },
          },
    }),
  );
  app.use(cookieParser());

  app.enableCors({
    origin: (origin, callback) => {
      if (!origin || appConfig.corsOrigins.includes(origin)) {
        callback(null, true);
        return;
      }
      callback(new Error("Origin not allowed by CORS policy"), false);
    },
    credentials: true,
    methods: ["GET", "POST", "PATCH", "PUT", "DELETE", "OPTIONS"],
    allowedHeaders: [
      "Content-Type",
      "Authorization",
      "X-Requested-With",
      "x-api-key",
      "x-request-id",
      "x-ghost-trace-id",
    ],
    exposedHeaders: [
      "x-request-id",
      "retry-after",
      "x-ratelimit-limit",
      "x-ratelimit-remaining",
    ],
  });

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      transformOptions: { enableImplicitConversion: true },
    }),
  );

  if (appConfig.swaggerEnabled) {
    const swaggerConfig = new DocumentBuilder()
      .setTitle("Ghost Request API")
      .setDescription(
        "API execution intelligence backend, telemetry ingestion, observability, and alerting API.",
      )
      .setVersion("1.0")
      .addBearerAuth()
      .addApiKey(
        {
          type: "apiKey",
          name: "x-api-key",
          in: "header",
          description:
            "Project API key for telemetry ingestion (gr_<8hex>_<secret>).",
        },
        "api-key",
      )
      .build();

    const document = SwaggerModule.createDocument(app, swaggerConfig);
    SwaggerModule.setup("api/docs", app, document, {
      swaggerOptions: { persistAuthorization: false },
    });
  }

  app.enableShutdownHooks();
  await app.listen(appConfig.port);
  logger.log(`Ghost Request API listening on port ${appConfig.port}`);
}

void bootstrap();
