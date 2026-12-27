import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ConflictException, ForbiddenException } from '@nestjs/common';

import { OccurrencesService } from './occurrences.service.js';

import { PrismaService } from '../../database/prisma/prisma.service.js';

import {
  HistoryEventType,
  OccurrenceStatus,
  Priority,
} from '../../generated/prisma/enums.js';

import type { AuthenticatedUser } from '../auth/auth.types.js';

describe('OccurrencesService - updateAttendance', () => {
  let service: OccurrencesService;

  const manager: AuthenticatedUser = {
    id: 2,
    name: 'Gestor Resolve Aí',
    email: 'gestor@example.com',
    role: 'GESTOR',
    createdAt: new Date(),
  };

  const anotherManager: AuthenticatedUser = {
    id: 4,
    name: 'Outro Gestor',
    email: 'outro@example.com',
    role: 'GESTOR',
    createdAt: new Date(),
  };

  const occurrence = {
    id: 3,
    status: OccurrenceStatus.em_analise,
    priority: Priority.alta,
    responsableId: 2,
    version: 4,
    solutionApplied: null,
    observation: null,
    finishedAt: null,
  };

  const txMock = {
    occurrence: {
      findUnique: vi.fn(),
      updateMany: vi.fn(),
      findUniqueOrThrow: vi.fn(),
    },
    user: {
      findFirst: vi.fn(),
    },
    historyEvent: {
      create: vi.fn(),
    },
  };

  const prismaMock = {
    $transaction: vi.fn(),
  };

  beforeEach(() => {
    vi.clearAllMocks();

    prismaMock.$transaction.mockImplementation(
      async (callback: (tx: typeof txMock) => Promise<unknown>) =>
        callback(txMock),
    );

    service = new OccurrencesService(prismaMock as unknown as PrismaService);
  });

  it('should not allow another manager to update the attendance', async () => {
    txMock.occurrence.findUnique.mockResolvedValue(occurrence);

    await expect(
      service.updateAttendance(
        3,
        {
          version: 4,
          status: OccurrenceStatus.em_atendimento,
        },
        anotherManager,
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);

    expect(txMock.occurrence.updateMany).not.toHaveBeenCalled();

    expect(txMock.historyEvent.create).not.toHaveBeenCalled();
  });

  it('should reject an outdated occurrence version', async () => {
    txMock.occurrence.findUnique.mockResolvedValue(occurrence);

    await expect(
      service.updateAttendance(
        3,
        {
          version: 3,
          status: OccurrenceStatus.em_atendimento,
        },
        manager,
      ),
    ).rejects.toBeInstanceOf(ConflictException);

    expect(txMock.occurrence.updateMany).not.toHaveBeenCalled();
  });

  it('should reject an invalid status transition', async () => {
    txMock.occurrence.findUnique.mockResolvedValue(occurrence);

    await expect(
      service.updateAttendance(
        3,
        {
          version: 4,
          status: OccurrenceStatus.concluido,
        },
        manager,
      ),
    ).rejects.toBeInstanceOf(ConflictException);

    expect(txMock.occurrence.updateMany).not.toHaveBeenCalled();
  });

  it('should not create events when no effective change is requested', async () => {
    txMock.occurrence.findUnique.mockResolvedValue(occurrence);

    const result = await service.updateAttendance(
      3,
      {
        version: 4,
      },
      manager,
    );

    expect(result.changed).toBe(false);

    expect(result.history).toEqual([]);

    expect(txMock.occurrence.updateMany).not.toHaveBeenCalled();

    expect(txMock.historyEvent.create).not.toHaveBeenCalled();
  });

  it('should update the status and register a history event', async () => {
    txMock.occurrence.findUnique.mockResolvedValue(occurrence);

    txMock.occurrence.updateMany.mockResolvedValue({
      count: 1,
    });

    txMock.occurrence.findUniqueOrThrow.mockResolvedValue({
      ...occurrence,
      status: OccurrenceStatus.em_atendimento,
      version: 5,
    });

    txMock.historyEvent.create.mockResolvedValue({
      id: 20,
      occurrenceId: 3,
      authorId: 2,
      type: HistoryEventType.status_changed,
      timestamp: new Date(),
      authorNameSnapshot: manager.name,
      authorRoleSnapshot: manager.role,
      description: 'Atendimento iniciado',
      metadata: {
        previousStatus: OccurrenceStatus.em_analise,
        newStatus: OccurrenceStatus.em_atendimento,
      },
    });

    const result = await service.updateAttendance(
      3,
      {
        version: 4,
        status: OccurrenceStatus.em_atendimento,
      },
      manager,
    );

    expect(result.changed).toBe(true);

    expect(result.occurrence.status).toBe(OccurrenceStatus.em_atendimento);

    expect(result.occurrence.version).toBe(5);

    expect(result.history).toHaveLength(1);

    expect(result.history[0].type).toBe(HistoryEventType.status_changed);

    expect(txMock.occurrence.updateMany).toHaveBeenCalled();

    expect(txMock.historyEvent.create).toHaveBeenCalled();
  });

  it('should reject an update when another operation changes the occurrence first', async () => {
    txMock.occurrence.findUnique.mockResolvedValue(occurrence);

    // Simula que outra requisição atualizou o registro primeiro.
    txMock.occurrence.updateMany.mockResolvedValue({
      count: 0,
    });

    await expect(
      service.updateAttendance(
        3,
        {
          version: 4,
          status: OccurrenceStatus.em_atendimento,
        },
        manager,
      ),
    ).rejects.toBeInstanceOf(ConflictException);

    expect(txMock.historyEvent.create).not.toHaveBeenCalled();
  });

  it('should reject a second manager trying to assume an occurrence', async () => {
    txMock.occurrence.updateMany.mockResolvedValue({
      count: 0,
    });

    await expect(
      service.assume(3, { priority: Priority.alta }, manager),
    ).rejects.toBeInstanceOf(ConflictException);

    expect(txMock.historyEvent.create).not.toHaveBeenCalled();

    expect(txMock.occurrence.findUniqueOrThrow).not.toHaveBeenCalled();
  });

  it('should reject cancellation when another operation changes the occurrence first', async () => {
    txMock.occurrence.findUnique.mockResolvedValue({
      id: 3,
      status: OccurrenceStatus.analise_pendente,
      responsableId: null,
      version: 4,
    });

    txMock.occurrence.updateMany.mockResolvedValue({
      count: 0,
    });

    await expect(
      service.cancelDuringTriage(
        3,
        {
          cancellationReason: 'Solicitação duplicada.',
        },
        manager,
      ),
    ).rejects.toBeInstanceOf(ConflictException);

    expect(txMock.historyEvent.create).not.toHaveBeenCalled();
  });
});

describe('OccurrencesService - manager lists', () => {
  const findMany = vi.fn();
  const service = new OccurrencesService({
    occurrence: { findMany },
  } as unknown as PrismaService);
  const pagination = { page: 1, pageSize: 10 };

  beforeEach(() => {
    findMany.mockReset().mockResolvedValue([]);
  });

  it.each([
    ['findReviewQueue', () => service.findReviewQueue(pagination)],
    ['findMyAttendances', () => service.findMyAttendances(2, pagination)],
    ['findAllAdmin', () => service.findAllAdmin(pagination)],
    ['findFinished', () => service.findFinished(pagination)],
  ])(
    'should include only the id and name of the requester in %s',
    async (_method, list) => {
      await list();

      expect(findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          include: expect.objectContaining({
            createdBy: { select: { id: true, name: true } },
          }),
        }),
      );
    },
  );
});
