import { randomBytes } from 'node:crypto';

import { Body, Controller, Post, ValidationPipe } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import sharp from 'sharp';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { MAX_PHOTO_SIZE } from '../modules/occurrences/constants/occurrences.constants.js';
import { CreateOccurrenceDto } from '../modules/occurrences/dto/create-occurrence.dto.js';
import { configureJsonBodyLimit, JSON_BODY_LIMIT } from './body-parser.util.js';

@Controller('occurrences')
class PhotoController {
  @Post()
  create(@Body() dto: CreateOccurrenceDto) {
    return { photoLength: dto.photoDataUrl?.length };
  }
}

function createPhoto(width: number, height: number): Promise<Buffer> {
  // Pixels aleatórios não comprimem, então o arquivo fica do tamanho desejado.
  return sharp(randomBytes(width * height * 3), {
    raw: { width, height, channels: 3 },
  })
    .png()
    .toBuffer();
}

describe('configureJsonBodyLimit', () => {
  let app: NestExpressApplication;

  const occurrence = {
    title: 'Vazamento na cozinha',
    description: 'Existe um vazamento de água próximo à pia da cozinha.',
    category: 'hidraulica',
    location: 'Bloco 3 - Cozinha',
  };

  const send = (photo: Buffer) =>
    request(app.getHttpServer())
      .post('/occurrences')
      .send({
        ...occurrence,
        photoDataUrl: `data:image/png;base64,${photo.toString('base64')}`,
      });

  beforeAll(async () => {
    const moduleFixture = await Test.createTestingModule({
      controllers: [PhotoController],
    }).compile();

    app = moduleFixture.createNestApplication<NestExpressApplication>();
    configureJsonBodyLimit(app);
    app.useGlobalPipes(
      new ValidationPipe({
        transform: true,
        whitelist: true,
        forbidNonWhitelisted: true,
      }),
    );
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  it('deve aceitar uma foto maior que o limite padrão de 100 KB', async () => {
    const photo = await createPhoto(300, 300);

    expect(photo.length).toBeGreaterThan(100 * 1024);
    await send(photo).expect(201);
  });

  it('deve aceitar uma foto próxima do limite de 5 MiB', async () => {
    const photo = await createPhoto(1320, 1320);

    expect(photo.length).toBeGreaterThan(MAX_PHOTO_SIZE * 0.99);
    expect(photo.length).toBeLessThanOrEqual(MAX_PHOTO_SIZE);
    await send(photo).expect(201);
  });

  it('deve explicar o limite quando a foto passa de 5 MiB', async () => {
    const response = await send(Buffer.alloc(MAX_PHOTO_SIZE + 1)).expect(400);

    expect(response.body.message).toContain(
      'A imagem deve ser JPEG, PNG ou WebP, válida e ter entre 1 byte e 5 MiB.',
    );
  });

  it('deve recusar um corpo maior que o limite configurado', async () => {
    await request(app.getHttpServer())
      .post('/occurrences')
      .send({ ...occurrence, location: 'a'.repeat(JSON_BODY_LIMIT) })
      .expect(413);
  });
});
