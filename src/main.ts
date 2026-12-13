import { setupApiDocumentation } from './app/swagger/document';
import { HttpAdapterHost, NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module';
import cookieParser from 'cookie-parser';
import { ValidationPipe } from '@nestjs/common';
import dotenv from 'dotenv';
import { UtilsInterceptor } from './app/utils/utils.interceptor';
import { GlobalExceptionFilter } from './app/middlewares/globalErrors.filter';
import { securityHeaders } from './app/middlewares/security-headers';
import config from './app/config';
import { validateProductionEnvironment } from './app/config/validate-production';
dotenv.config();

async function bootstrap() {
  validateProductionEnvironment(process.env);
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    logger: ['error', 'warn'],
    rawBody: true,
  });

  // Behind Nginx/Docker the client IP arrives in X-Forwarded-For; rate limiting
  // and reCAPTCHA remoteip need it. Only enable for a known proxy hop count/subnet.
  if (config.trustProxy) {
    const hops = Number(config.trustProxy);
    app.set('trust proxy', Number.isInteger(hops) ? hops : config.trustProxy);
  }

  app.disable('x-powered-by');
  app.use(securityHeaders);
  app.use(cookieParser());
  app.enableCors({
    origin:
      config.corsOrigin === '*'
        ? true
        : config.corsOrigin.split(',').map((origin) => origin.trim()),
    credentials: true,
  });

  app.setGlobalPrefix('api/v1', {
    exclude: ['', 'health'],
  });

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      transform: true,
    }),
  );
  app.useGlobalInterceptors(new UtilsInterceptor());
  const httpAdapterHost = app.get(HttpAdapterHost);
  app.useGlobalFilters(new GlobalExceptionFilter(httpAdapterHost));

  setupApiDocumentation(app);

  await app.listen(config.port, () => {
    console.log(`Server is running on http://localhost:${config.port}`);
    console.log(`Swagger: http://localhost:${config.port}/api/docs`);
  });
}
bootstrap().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
