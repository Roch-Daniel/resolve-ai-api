import sharp from 'sharp';
import {
  ValidationArguments,
  ValidatorConstraint,
  ValidatorConstraintInterface,
} from 'class-validator';

import {
  MAX_PHOTO_BASE64_LENGTH,
  MAX_PHOTO_SIZE,
} from '../constants/occurrences.constants.js';

const MAX_IMAGE_PIXELS = 40_000_000;

@ValidatorConstraint({
  name: 'isValidPhotoDataUrl',
  async: true,
})
export class PhotoDataUrlValidator implements ValidatorConstraintInterface {
  async validate(value: unknown): Promise<boolean> {
    if (value === undefined || value === null) {
      return true;
    }

    if (typeof value !== 'string') {
      return false;
    }

    const match =
      /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/]+={0,2})$/i.exec(
        value,
      );

    if (!match) {
      return false;
    }

    const mimeType = match[1].toLowerCase();
    const base64 = match[2];

    if (
      base64.length === 0 ||
      base64.length > MAX_PHOTO_BASE64_LENGTH ||
      base64.length % 4 !== 0
    ) {
      return false;
    }

    const buffer = Buffer.from(base64, 'base64');

    if (
      buffer.length < 1 ||
      buffer.length > MAX_PHOTO_SIZE ||
      buffer.toString('base64') !== base64
    ) {
      return false;
    }

    const expectedFormat = {
      jpeg: 'jpeg',
      png: 'png',
      webp: 'webp',
    }[mimeType];

    try {
      const metadata = await sharp(buffer, {
        limitInputPixels: MAX_IMAGE_PIXELS,
      }).metadata();

      if (metadata.format !== expectedFormat) {
        return false;
      }

      // Força a decodificação dos pixels para detectar arquivos corrompidos.
      await sharp(buffer, {
        limitInputPixels: MAX_IMAGE_PIXELS,
      }).stats();

      return true;
    } catch {
      return false;
    }
  }

  defaultMessage(_args: ValidationArguments): string {
    return 'A imagem deve ser JPEG, PNG ou WebP, válida e ter entre 1 byte e 5 MiB.';
  }
}
