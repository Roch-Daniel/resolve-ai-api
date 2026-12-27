import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';

import {
  HistoryEventType,
  OccurrenceStatus,
  Priority,
} from '../../generated/prisma/enums.js';

import { PrismaService } from '../../database/prisma/prisma.service.js';
import { CreateOccurrenceDto } from './dto/create-occurrence.dto.js';
import { ListOccurrencesQueryDto } from './dto/list-occurrences-query.dto.js';
import { AssumeOccurrenceDto } from './dto/assume-occurrence.dto.js';
import { ReviewOccurrencesQueryDto } from './dto/review-occurrences-query.dto.js';
import { MyAttendancesQueryDto } from './dto/my-attendances-query.dto.js';

import type { AuthenticatedUser } from '../auth/auth.types.js';
import {
  ACTIVE_STATUSES,
  FINAL_STATUSES,
} from './constants/occurrences.constants.js';
import { getCategoryLabel } from '../categories/constants/categories.constants.js';
import { CancelOccurrenceDto } from './dto/cancel-occurrence.dto.js';
import { UpdateOccurrenceAttendanceDto } from './dto/update-occurrence-attendance.dto.js';

import { AdminOccurrencesQueryDto } from './dto/admin-occurrences-query.dto.js';
import { FinishedOccurrencesQueryDto } from './dto/finished-occurrences-query.dto.js';
import { RecentOccurrencesQueryDto } from './dto/recent-occurrences-query.dto.js';

type SearchableOccurrence = {
  id: number;
  title: string;
  description: string;
  category: string;
  location: string;
  responsable?: {
    id: number;
    name: string;
  } | null;
};

// Só id e nome: os demais dados do solicitante não saem nas listagens.
const INCLUDE_CREATED_BY = {
  createdBy: { select: { id: true, name: true } },
} as const;

@Injectable()
export class OccurrencesService {
  constructor(private readonly prisma: PrismaService) {}

  async create(dto: CreateOccurrenceDto, user: AuthenticatedUser) {
    return this.prisma.$transaction(async (tx) => {
      const occurrence = await tx.occurrence.create({
        data: {
          title: dto.title,
          description: dto.description,
          category: dto.category,
          location: dto.location,
          photoDataUrl: dto.photoDataUrl ?? null,

          status: OccurrenceStatus.analise_pendente,
          priority: null,
          responsableId: null,
          createdById: user.id,
          evaluated: false,
        },
      });

      const initialEvent = await tx.historyEvent.create({
        data: {
          occurrenceId: occurrence.id,
          authorId: user.id,
          type: HistoryEventType.occurrence_created,
          authorNameSnapshot: user.name,
          authorRoleSnapshot: user.role,
          description: 'Solicitação registrada',
          metadata: {
            initialStatus: OccurrenceStatus.analise_pendente,
          },
        },
      });

      return {
        ...occurrence,
        history: [this.serializeHistoryEvent(initialEvent)],
      };
    });
  }

  async findMine(userId: number, filters: ListOccurrencesQueryDto) {
    const now = new Date();

    const occurrences = await this.prisma.occurrence.findMany({
      where: {
        createdById: userId,

        ...(filters.status
          ? { status: filters.status as OccurrenceStatus }
          : {}),

        ...(filters.priority ? { priority: filters.priority as Priority } : {}),

        ...(filters.category ? { category: filters.category } : {}),

        ...(filters.period
          ? {
              createdAt: {
                gte: new Date(
                  now.getTime() - filters.period * 24 * 60 * 60 * 1000,
                ),
                lte: now,
              },
            }
          : {}),
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });

    const filtered = this.searchOccurrences(occurrences, filters.search);

    return this.paginate(filtered, filters.page, filters.pageSize);
  }

  async findOne(id: number, user: AuthenticatedUser) {
    this.validateId(id);

    const occurrence = await this.prisma.occurrence.findUnique({
      where: { id },
    });

    if (!occurrence) {
      throw new NotFoundException('Ocorrência não encontrada.');
    }

    if (user.role === 'SOLICITANTE') {
      if (occurrence.createdById !== user.id) {
        throw new NotFoundException('Ocorrência não encontrada.');
      }

      return occurrence;
    }

    const isReviewable =
      occurrence.status === OccurrenceStatus.analise_pendente &&
      occurrence.responsableId === null;

    const isAssignedToCurrentManager =
      ACTIVE_STATUSES.includes(occurrence.status) &&
      occurrence.responsableId === user.id;

    const isFinalized = FINAL_STATUSES.includes(occurrence.status);

    if (!isReviewable && !isAssignedToCurrentManager && !isFinalized) {
      throw new NotFoundException('Ocorrência não encontrada.');
    }

    return occurrence;
  }

  async findHistory(id: number, user: AuthenticatedUser) {
    await this.findOne(id, user);

    const events = await this.prisma.historyEvent.findMany({
      where: {
        occurrenceId: id,
      },
      orderBy: [{ timestamp: 'asc' }, { id: 'asc' }],
    });

    return events.map((event) => this.serializeHistoryEvent(event));
  }

  private validateId(id: number): void {
    if (!Number.isSafeInteger(id) || id <= 0) {
      throw new BadRequestException('ID da ocorrência inválido.');
    }
  }

  private filterBySearch<T extends SearchableOccurrence>(
    occurrences: T[],
    search: string,
  ): T[] {
    const parsed = this.parseSearch(search);

    return occurrences.filter((occurrence) => {
      if (parsed.id !== undefined && occurrence.id !== parsed.id) {
        return false;
      }

      if (!parsed.text) {
        return true;
      }

      const searchableFields = [
        occurrence.title,
        occurrence.description,
        `OCC-${occurrence.id}`,
        occurrence.category,
        getCategoryLabel(occurrence.category),
        occurrence.location,
        ...(occurrence.responsable
          ? [
              occurrence.responsable.name,
              `responsavel ${occurrence.responsable.id}`,
            ]
          : []),
      ];

      return searchableFields.some((field) =>
        this.normalizeSearch(field).includes(parsed.text),
      );
    });
  }

  private parseSearch(search: string): {
    id?: number;
    text: string;
  } {
    const normalized = this.normalizeSearch(search);

    const prefixedId = normalized.match(
      /(?:^|\s)(?:occ|ocorrencia|id|chamado|protocolo|registro)\s*[-:#]?\s*([1-9]\d{0,9})(?=$|\s)/,
    );

    const leadingId = normalized.match(/^([1-9]\d{0,9})(?=$|\s)/);

    const match = prefixedId ?? leadingId;

    if (!match) {
      return { text: normalized };
    }

    const id = Number(match[1]);

    if (!Number.isSafeInteger(id) || id > 2_147_483_647) {
      return { text: normalized };
    }

    const remainingText = this.normalizeSearch(
      normalized.replace(match[0], ' '),
    );

    return {
      id,
      text: remainingText,
    };
  }

  private normalizeSearch(value: string): string {
    return value
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .trim()
      .replace(/\s+/g, ' ');
  }

  private serializeHistoryEvent<
    T extends {
      authorNameSnapshot: string;
      authorRoleSnapshot: string;
    },
  >(event: T) {
    const { authorNameSnapshot, authorRoleSnapshot, ...eventData } = event;

    return {
      ...eventData,
      authorSnapshot: {
        name: authorNameSnapshot,
        role: authorRoleSnapshot,
      },
    };
  }

  async findReviewQueue(filters: ReviewOccurrencesQueryDto) {
    const now = new Date();

    const occurrences = await this.prisma.occurrence.findMany({
      where: {
        status: OccurrenceStatus.analise_pendente,
        responsableId: null,

        ...(filters.priority ? { priority: filters.priority as Priority } : {}),

        ...(filters.category ? { category: filters.category } : {}),

        ...(filters.period
          ? {
              createdAt: {
                gte: new Date(
                  now.getTime() - filters.period * 24 * 60 * 60 * 1000,
                ),
                lte: now,
              },
            }
          : {}),
      },
      include: INCLUDE_CREATED_BY,
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });

    const filtered = this.searchOccurrences(occurrences, filters.search);

    return this.paginate(filtered, filters.page, filters.pageSize);
  }

  async findMyAttendances(userId: number, filters: MyAttendancesQueryDto) {
    const now = new Date();

    const occurrences = await this.prisma.occurrence.findMany({
      where: {
        responsableId: userId,
        status: {
          in: ACTIVE_STATUSES,
        },

        ...(filters.status
          ? { status: filters.status as OccurrenceStatus }
          : {}),

        ...(filters.priority ? { priority: filters.priority as Priority } : {}),

        ...(filters.category ? { category: filters.category } : {}),

        ...(filters.period
          ? {
              createdAt: {
                gte: new Date(
                  now.getTime() - filters.period * 24 * 60 * 60 * 1000,
                ),
                lte: now,
              },
            }
          : {}),
      },
      include: INCLUDE_CREATED_BY,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });

    const filtered = this.searchOccurrences(occurrences, filters.search);

    return this.paginate(filtered, filters.page, filters.pageSize);
  }

  async findAllAdmin(filters: AdminOccurrencesQueryDto) {
    const now = new Date();

    const occurrences = await this.prisma.occurrence.findMany({
      where: {
        ...(filters.status
          ? { status: filters.status as OccurrenceStatus }
          : {}),

        ...(filters.priority ? { priority: filters.priority as Priority } : {}),

        ...(filters.category ? { category: filters.category } : {}),

        ...(filters.period
          ? {
              createdAt: {
                gte: new Date(
                  now.getTime() - filters.period * 24 * 60 * 60 * 1000,
                ),
                lte: now,
              },
            }
          : {}),
      },
      include: INCLUDE_CREATED_BY,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });

    const filtered = this.searchOccurrences(occurrences, filters.search);

    return this.paginate(filtered, filters.page, filters.pageSize);
  }

  async findFinished(filters: FinishedOccurrencesQueryDto) {
    const now = new Date();

    const occurrences = await this.prisma.occurrence.findMany({
      where: {
        status: filters.status
          ? (filters.status as OccurrenceStatus)
          : {
              in: FINAL_STATUSES,
            },

        ...(filters.priority ? { priority: filters.priority as Priority } : {}),

        ...(filters.category ? { category: filters.category } : {}),

        ...(filters.period
          ? {
              finishedAt: {
                gte: new Date(
                  now.getTime() - filters.period * 24 * 60 * 60 * 1000,
                ),
                lte: now,
              },
            }
          : {}),
      },
      include: {
        ...INCLUDE_CREATED_BY,
        responsable: {
          select: {
            id: true,
            name: true,
          },
        },
      },
      orderBy: [{ finishedAt: 'desc' }, { id: 'desc' }],
    });

    const filtered = this.searchOccurrences(occurrences, filters.search);

    return this.paginate(filtered, filters.page, filters.pageSize);
  }

  async assume(id: number, dto: AssumeOccurrenceDto, user: AuthenticatedUser) {
    this.validateId(id);

    if (user.role !== 'GESTOR') {
      throw new ForbiddenException(
        'Somente gestores podem assumir ocorrências.',
      );
    }

    return this.prisma.$transaction(async (tx) => {
      const result = await tx.occurrence.updateMany({
        where: {
          id,
          status: OccurrenceStatus.analise_pendente,
          responsableId: null,
        },
        data: {
          priority: dto.priority,
          status: OccurrenceStatus.em_analise,
          responsableId: user.id,
          version: {
            increment: 1,
          },
        },
      });

      if (result.count !== 1) {
        throw new ConflictException(
          'Esta ocorrência não está mais disponível para assumir.',
        );
      }

      const updatedOccurrence = await tx.occurrence.findUniqueOrThrow({
        where: { id },
      });

      const eventAuthor = {
        occurrenceId: id,
        authorId: user.id,
        authorNameSnapshot: user.name,
        authorRoleSnapshot: user.role,
      };

      const events = [];

      // Evento 1: mudança da prioridade.
      const priorityEvent = await tx.historyEvent.create({
        data: {
          ...eventAuthor,
          type: HistoryEventType.priority_changed,
          description: 'Prioridade definida',
          metadata: {
            previousPriority: null,
            newPriority: dto.priority,
          },
        },
      });

      events.push(priorityEvent);

      // Evento 2: atribuição do gestor responsável.
      const assigneeEvent = await tx.historyEvent.create({
        data: {
          ...eventAuthor,
          type: HistoryEventType.assignee_assigned,
          description: `Responsável designado: ${user.name}`,
          metadata: {
            assigneeId: user.id,
            assigneeName: user.name,
          },
          newResponsibleId: user.id,
          newResponsibleNameSnapshot: user.name,
        },
      });

      events.push(assigneeEvent);

      // Evento 3: alteração do status.
      const statusEvent = await tx.historyEvent.create({
        data: {
          ...eventAuthor,
          type: HistoryEventType.status_changed,
          description: 'Ocorrência assumida para análise',
          metadata: {
            previousStatus: OccurrenceStatus.analise_pendente,
            newStatus: OccurrenceStatus.em_analise,
          },
        },
      });

      events.push(statusEvent);

      return {
        ...updatedOccurrence,
        history: events.map((event) => this.serializeHistoryEvent(event)),
      };
    });
  }

  async cancelDuringTriage(
    id: number,
    dto: CancelOccurrenceDto,
    user: AuthenticatedUser,
  ) {
    this.validateId(id);

    if (user.role !== 'GESTOR') {
      throw new ForbiddenException(
        'Somente gestores podem cancelar ocorrências.',
      );
    }

    return this.prisma.$transaction(async (tx) => {
      const occurrence = await tx.occurrence.findUnique({
        where: { id },
      });

      if (!occurrence) {
        throw new NotFoundException('Ocorrência não encontrada.');
      }

      if (
        occurrence.status !== OccurrenceStatus.analise_pendente ||
        occurrence.responsableId !== null
      ) {
        throw new ConflictException(
          'Somente ocorrências pendentes e sem responsável podem ser canceladas durante a triagem.',
        );
      }

      const result = await tx.occurrence.updateMany({
        where: {
          id,
          status: OccurrenceStatus.analise_pendente,
          responsableId: null,
          version: occurrence.version,
        },
        data: {
          status: OccurrenceStatus.cancelado,
          finishedAt: new Date(),
          version: {
            increment: 1,
          },
        },
      });

      if (result.count !== 1) {
        throw new ConflictException(
          'A ocorrência foi modificada por outra operação. Consulte os dados atualizados.',
        );
      }

      const updatedOccurrence = await tx.occurrence.findUniqueOrThrow({
        where: { id },
      });

      const event = await tx.historyEvent.create({
        data: {
          occurrenceId: id,
          authorId: user.id,
          type: HistoryEventType.status_changed,
          authorNameSnapshot: user.name,
          authorRoleSnapshot: user.role,
          description: 'Ocorrência cancelada durante a triagem',
          metadata: {
            previousStatus: OccurrenceStatus.analise_pendente,
            newStatus: OccurrenceStatus.cancelado,
            reason: dto.cancellationReason,
          },
        },
      });

      return {
        ...updatedOccurrence,
        history: [this.serializeHistoryEvent(event)],
      };
    });
  }

  async updateAttendance(
    id: number,
    dto: UpdateOccurrenceAttendanceDto,
    user: AuthenticatedUser,
  ) {
    this.validateId(id);

    if (user.role !== 'GESTOR') {
      throw new ForbiddenException(
        'Somente gestores podem atualizar atendimentos.',
      );
    }

    return this.prisma.$transaction(async (tx) => {
      const current = await tx.occurrence.findUnique({
        where: { id },
      });

      if (!current) {
        throw new NotFoundException('Ocorrência não encontrada.');
      }

      // Apenas o gestor responsável pode modificar o atendimento.
      if (current.responsableId !== user.id) {
        throw new ForbiddenException(
          'Somente o gestor responsável pode alterar este atendimento.',
        );
      }

      // Ocorrências finalizadas não podem ser modificadas.
      if (FINAL_STATUSES.includes(current.status)) {
        throw new ConflictException('Esta ocorrência já foi finalizada.');
      }

      // Verifica se o frontend está usando a versão atual.
      if (current.version !== dto.version) {
        throw new ConflictException(
          'A ocorrência foi atualizada. Consulte os dados mais recentes.',
        );
      }

      const nextStatus = dto.status ?? current.status;

      const statusChanged =
        dto.status !== undefined && dto.status !== current.status;

      if (statusChanged) {
        const allowedTransitions: Partial<
          Record<OccurrenceStatus, OccurrenceStatus[]>
        > = {
          [OccurrenceStatus.em_analise]: [
            OccurrenceStatus.em_atendimento,
            OccurrenceStatus.cancelado,
          ],
          [OccurrenceStatus.em_atendimento]: [
            OccurrenceStatus.concluido,
            OccurrenceStatus.cancelado,
          ],
        };

        const allowed = allowedTransitions[current.status] ?? [];

        if (!allowed.includes(nextStatus)) {
          throw new ConflictException(
            `Transição de ${current.status} para ${nextStatus} não permitida.`,
          );
        }
      }

      // Motivo é obrigatório quando o status muda para cancelado.
      if (
        nextStatus === OccurrenceStatus.cancelado &&
        !dto.cancellationReason
      ) {
        throw new BadRequestException('Informe o motivo do cancelamento.');
      }

      if (
        dto.cancellationReason !== undefined &&
        nextStatus !== OccurrenceStatus.cancelado
      ) {
        throw new BadRequestException(
          'O motivo só pode ser informado durante o cancelamento.',
        );
      }

      // Verifica se a nova prioridade realmente mudou.
      const priorityChanged =
        dto.priority !== undefined && dto.priority !== current.priority;

      // Verifica se a solução realmente mudou.
      const solutionChanged =
        dto.solutionApplied !== undefined &&
        dto.solutionApplied !== current.solutionApplied;

      const observationValue =
        dto.observation === undefined ? undefined : dto.observation || null;

      const observationChanged =
        dto.observation !== undefined &&
        observationValue !== current.observation;

      // Verifica se haverá transferência de responsável.
      const responsibleChanged =
        dto.responsable !== undefined &&
        dto.responsable !== current.responsableId;

      let newResponsible: { id: number; name: string } | null = null;

      if (responsibleChanged) {
        newResponsible = await tx.user.findFirst({
          where: {
            id: dto.responsable,
            role: 'GESTOR',
          },
          select: {
            id: true,
            name: true,
          },
        });

        if (!newResponsible) {
          throw new BadRequestException(
            'O responsável informado não existe ou não é um gestor.',
          );
        }
      }

      const changed =
        priorityChanged ||
        solutionChanged ||
        observationChanged ||
        responsibleChanged ||
        statusChanged;

      if (!changed) {
        return {
          occurrence: current,
          changed: false,
          history: [],
        };
      }

      // Prepara somente os campos que realmente mudaram.
      const updateData: {
        version: { increment: number };
        priority?: Priority;
        solutionApplied?: string;
        responsableId?: number;
        status?: OccurrenceStatus;
        finishedAt?: Date;
        observation?: string | null;
      } = {
        version: { increment: 1 },
      };

      if (priorityChanged) {
        updateData.priority = dto.priority!;
      }

      if (solutionChanged) {
        updateData.solutionApplied = dto.solutionApplied!;
      }

      if (observationChanged) {
        updateData.observation = observationValue;
      }

      if (responsibleChanged && newResponsible) {
        updateData.responsableId = newResponsible.id;
      }

      if (statusChanged) {
        updateData.status = nextStatus;

        if (FINAL_STATUSES.includes(nextStatus)) {
          updateData.finishedAt = new Date();
        }
      }

      // Atualização condicional para proteger contra concorrência.
      const result = await tx.occurrence.updateMany({
        where: {
          id,
          version: dto.version,
          responsableId: user.id,
          status: current.status,
        },
        data: updateData,
      });

      if (result.count !== 1) {
        throw new ConflictException(
          'A ocorrência foi modificada por outra operação. Atualize os dados e tente novamente.',
        );
      }

      const updatedOccurrence = await tx.occurrence.findUniqueOrThrow({
        where: { id },
      });

      const eventAuthor = {
        occurrenceId: id,
        authorId: user.id,
        authorNameSnapshot: user.name,
        authorRoleSnapshot: user.role,
      };

      const events = [];

      if (priorityChanged) {
        const event = await tx.historyEvent.create({
          data: {
            ...eventAuthor,
            type: HistoryEventType.priority_changed,
            description: 'Prioridade alterada',
            metadata: {
              previousPriority: current.priority,
              newPriority: dto.priority!,
            },
          },
        });

        events.push(event);
      }

      if (responsibleChanged && newResponsible) {
        const event = await tx.historyEvent.create({
          data: {
            ...eventAuthor,
            type: HistoryEventType.assignee_changed,
            description: `Responsável transferido de ${user.name} para ${newResponsible.name}`,
            metadata: {
              previousAssigneeId: user.id,
              previousAssigneeName: user.name,
              newAssigneeId: newResponsible.id,
              newAssigneeName: newResponsible.name,
            },
            previousResponsibleId: user.id,
            previousResponsibleNameSnapshot: user.name,
            newResponsibleId: newResponsible.id,
            newResponsibleNameSnapshot: newResponsible.name,
          },
        });

        events.push(event);
      }

      if (observationChanged) {
        const event = await tx.historyEvent.create({
          data: {
            ...eventAuthor,
            type: HistoryEventType.observation_updated,
            description:
              observationValue === null
                ? 'Observação do atendimento removida'
                : 'Observação do atendimento atualizada',
            metadata: {
              previousObservation: current.observation,
              newObservation: observationValue,
            },
          },
        });

        events.push(event);
      }

      if (statusChanged) {
        const event = await tx.historyEvent.create({
          data: {
            ...eventAuthor,
            type: HistoryEventType.status_changed,
            description:
              nextStatus === OccurrenceStatus.cancelado
                ? 'Ocorrência cancelada durante o atendimento'
                : nextStatus === OccurrenceStatus.concluido
                  ? 'Ocorrência concluída'
                  : 'Atendimento iniciado',
            metadata: {
              previousStatus: current.status,
              newStatus: nextStatus,
              ...(nextStatus === OccurrenceStatus.cancelado
                ? { reason: dto.cancellationReason }
                : {}),
            },
          },
        });

        events.push(event);
      }

      return {
        occurrence: updatedOccurrence,
        changed: true,
        history: events.map((event) => this.serializeHistoryEvent(event)),
      };
    });
  }

  private paginate<T>(items: T[], page: number, pageSize: number) {
    const total = items.length;

    const startIndex = (page - 1) * pageSize;

    return {
      items: items.slice(startIndex, startIndex + pageSize),
      page,
      pageSize,
      total,
      totalPages: Math.max(1, Math.ceil(total / pageSize)),
    };
  }

  private searchOccurrences<T extends SearchableOccurrence>(
    occurrences: T[],
    search?: string,
  ): T[] {
    if (!search) {
      return occurrences;
    }

    return this.filterBySearch(occurrences, search);
  }

  async findRecent(filters: RecentOccurrencesQueryDto) {
    return this.prisma.occurrence.findMany({
      take: filters.limit,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
  }
}
