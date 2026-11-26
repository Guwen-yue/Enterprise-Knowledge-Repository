import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { NestExpressApplication } from '@nestjs/platform-express';
import { resolve } from 'node:path';
import { existsSync } from 'node:fs';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  app.setGlobalPrefix('api');
  app.enableCors({ origin: (process.env.CORS_ORIGINS || 'http://127.0.0.1:5173,http://localhost:5173').split(','), credentials: true });
  const frontend = resolve(__dirname, '../../frontend/dist');
  if (existsSync(frontend)) app.useStaticAssets(frontend);
  await app.listen(Number(process.env.PORT || 3100), process.env.HOST || '127.0.0.1');
}
void bootstrap();
