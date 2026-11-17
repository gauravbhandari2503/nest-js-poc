import { Injectable } from '@nestjs/common';
import { DomainError } from '../../../common/errors/domain-error.js';
import { ErrorCode } from '../../../common/errors/error-codes.js';
import type { Prisma } from '../../../generated/prisma/client.js';
import { PrismaService } from '../../../infra/prisma/prisma.service.js';
import { type AuditActor, AuditService } from '../../audit/index.js';
import type { CityDto, CreateCityDto, UpdateCityDto } from '../dto/city.dto.js';
import { toCityDto } from '../dto/catalog.mapper.js';

const exists = () =>
  new DomainError(
    ErrorCode.CityExists,
    'A city with this name already exists in that state',
  );

@Injectable()
export class CityService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async create(
    actor: AuditActor,
    dto: CreateCityDto,
    ip?: string,
  ): Promise<CityDto> {
    return this.prisma
      .$transaction(async (tx) => {
        await this.assertFree(tx, dto.name, dto.state);
        const city = await tx.city.create({
          data: { name: dto.name, state: dto.state },
        });
        await this.audit.record(tx, {
          actor,
          module: 'catalog',
          action: 'city.created',
          entityType: 'city',
          entityId: city.id,
          after: { name: city.name, state: city.state },
          ip,
        });
        return toCityDto(city);
      })
      .catch(rethrowDuplicate);
  }

  /** Rename, move to another state, or switch on/off. A city is never deleted: theaters refer to it. */
  async update(
    actor: AuditActor,
    id: string,
    dto: UpdateCityDto,
    ip?: string,
  ): Promise<CityDto> {
    if (
      dto.name === undefined &&
      dto.state === undefined &&
      dto.isActive === undefined
    ) {
      throw new DomainError(
        ErrorCode.ValidationFailed,
        'Request validation failed',
        {
          errors: [
            { field: 'body', message: 'send name, state and/or isActive' },
          ],
        },
      );
    }
    return this.prisma
      .$transaction(async (tx) => {
        const current = await tx.city.findUnique({ where: { id } });
        if (!current)
          throw new DomainError(ErrorCode.NotFound, 'City not found');

        const before: Record<string, string | boolean> = {};
        const after: Record<string, string | boolean> = {};
        for (const field of ['name', 'state', 'isActive'] as const) {
          const next = dto[field];
          if (next !== undefined && next !== current[field]) {
            before[field] = current[field];
            after[field] = next;
          }
        }
        if (Object.keys(after).length === 0) return toCityDto(current);

        const name = dto.name ?? current.name;
        const state = dto.state ?? current.state;
        if (name !== current.name || state !== current.state) {
          await this.assertFree(tx, name, state, id);
        }
        const city = await tx.city.update({ where: { id }, data: after });
        await this.audit.record(tx, {
          actor,
          module: 'catalog',
          action: 'city.updated',
          entityType: 'city',
          entityId: id,
          before,
          after,
          ip,
        });
        return toCityDto(city);
      })
      .catch(rethrowDuplicate);
  }

  /** Case-insensitive, so "mumbai" cannot sit beside "Mumbai". */
  private async assertFree(
    tx: Prisma.TransactionClient,
    name: string,
    state: string,
    exceptId?: string,
  ): Promise<void> {
    const clash = await tx.city.findFirst({
      where: {
        name: { equals: name, mode: 'insensitive' },
        state: { equals: state, mode: 'insensitive' },
        ...(exceptId ? { id: { not: exceptId } } : {}),
      },
      select: { id: true },
    });
    if (clash) throw exists();
  }
}

/** Two creates racing past the check above. */
function rethrowDuplicate(error: unknown): never {
  if ((error as { code?: string })?.code === 'P2002') throw exists();
  throw error;
}
