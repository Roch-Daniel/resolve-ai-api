import type { NestExpressApplication } from '@nestjs/platform-express';

import { MAX_PHOTO_BASE64_LENGTH } from '../modules/occurrences/constants/occurrences.constants.js';

// Espaço para os demais campos enviados no mesmo JSON da foto.
const OTHER_FIELDS_SIZE = 256 * 1024;

export const JSON_BODY_LIMIT = MAX_PHOTO_BASE64_LENGTH + OTHER_FIELDS_SIZE;

// O limite padrão do Express é 100 KB, menor que uma foto comum em base64.
export function configureJsonBodyLimit(app: NestExpressApplication): void {
  app.useBodyParser('json', { limit: JSON_BODY_LIMIT });
}
