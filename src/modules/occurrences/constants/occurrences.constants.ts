import { OccurrenceStatus } from '../../../generated/prisma/enums.js';

export const ACTIVE_STATUSES: OccurrenceStatus[] = [
  OccurrenceStatus.em_analise,
  OccurrenceStatus.em_atendimento,
];

export const FINAL_STATUSES: OccurrenceStatus[] = [
  OccurrenceStatus.concluido,
  OccurrenceStatus.cancelado,
];

export const MAX_PHOTO_SIZE = 5 * 1024 * 1024;

// Em base64, cada 3 bytes da imagem ocupam 4 caracteres.
export const MAX_PHOTO_BASE64_LENGTH = 4 * Math.ceil(MAX_PHOTO_SIZE / 3);
