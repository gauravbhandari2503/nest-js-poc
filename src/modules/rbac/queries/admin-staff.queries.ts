import { Injectable } from '@nestjs/common';
import {
  buildPage,
  dateSortKey,
  keysetOrderBy,
  keysetWhere,
  type Page,
  pageQueryLimit,
} from '../../../common/utils/pagination/index.js';
import type { Prisma } from '../../../generated/prisma/client.js';
import { PrismaService } from '../../../infra/prisma/prisma.service.js';
import { invitationStatus } from '../domain/staff-invitation.js';
import type {
  ListStaffInvitationsQueryDto,
  ListStaffQueryDto,
} from '../dto/list-staff-query.dto.js';
import type {
  RoleOptionDto,
  StaffDto,
  StaffInvitationDto,
} from '../dto/staff.dto.js';

/** A company's own staff, invitations and assignable roles. Always scoped by `companyId`. */
@Injectable()
export class AdminStaffQueries {
  constructor(private readonly prisma: PrismaService) {}

  async listStaff(
    companyId: string,
    query: ListStaffQueryDto,
  ): Promise<Page<StaffDto>> {
    const rows = await this.prisma.companyStaff.findMany({
      where: {
        AND: [
          { companyId },
          query.status === 'ACTIVE' ? { deactivatedAt: null } : {},
          query.status === 'DEACTIVATED'
            ? { deactivatedAt: { not: null } }
            : {},
          query.q
            ? {
                OR: [
                  { employeeId: { contains: query.q, mode: 'insensitive' } },
                  {
                    user: {
                      fullName: { contains: query.q, mode: 'insensitive' },
                    },
                  },
                  {
                    user: { email: { contains: query.q, mode: 'insensitive' } },
                  },
                ],
              }
            : {},
          keysetWhere(
            'createdAt',
            query.decodedCursor(),
            'desc',
            (v) => new Date(v),
          ),
        ],
      },
      orderBy: keysetOrderBy('createdAt', 'desc'),
      take: pageQueryLimit(query.limit),
      include: {
        user: { select: { email: true, fullName: true, phone: true } },
        role: { select: { id: true, name: true } },
        theaters: { select: { theaterId: true } },
      },
    });
    const page = buildPage(rows, query.limit, (row) => ({
      sortKey: dateSortKey(row.createdAt),
      id: row.id,
    }));
    return {
      items: page.items.map((row): StaffDto => ({
        id: row.id,
        userId: row.userId,
        email: row.user.email,
        fullName: row.user.fullName,
        phone: row.user.phone,
        employeeId: row.employeeId,
        isOwner: row.isOwner,
        status: row.deactivatedAt ? 'DEACTIVATED' : 'ACTIVE',
        role: row.role,
        theaterIds: row.theaters.map((t) => t.theaterId).sort(),
        createdAt: row.createdAt,
      })),
      page: page.page,
    };
  }

  async listInvitations(
    companyId: string,
    query: ListStaffInvitationsQueryDto,
  ): Promise<Page<StaffInvitationDto>> {
    const now = new Date();
    const byStatus: Prisma.StaffInvitationWhereInput =
      query.status === 'ACCEPTED'
        ? { acceptedAt: { not: null } }
        : query.status === 'PENDING'
          ? { acceptedAt: null, expiresAt: { gt: now } }
          : query.status === 'EXPIRED'
            ? { acceptedAt: null, expiresAt: { lte: now } }
            : {};
    const rows = await this.prisma.staffInvitation.findMany({
      where: {
        AND: [
          { companyId },
          byStatus,
          keysetWhere(
            'createdAt',
            query.decodedCursor(),
            'desc',
            (v) => new Date(v),
          ),
        ],
      },
      orderBy: keysetOrderBy('createdAt', 'desc'),
      take: pageQueryLimit(query.limit),
      include: { role: { select: { id: true, name: true } } },
    });
    const page = buildPage(rows, query.limit, (row) => ({
      sortKey: dateSortKey(row.createdAt),
      id: row.id,
    }));
    return {
      items: page.items.map((row) => ({
        id: row.id,
        email: row.email,
        employeeId: row.employeeId,
        role: row.role,
        theaterIds: row.theaterIds,
        status: invitationStatus(row, now),
        expiresAt: row.expiresAt,
        acceptedAt: row.acceptedAt,
        invitedBy: row.invitedBy,
        createdAt: row.createdAt,
      })),
      page: page.page,
    };
  }

  /** Roles a company may give: the shared system roles (not the owner) and its own. */
  async roles(companyId: string): Promise<RoleOptionDto[]> {
    const rows = await this.prisma.role.findMany({
      where: {
        OR: [
          { companyId: null, name: { not: 'COMPANY_OWNER' } },
          { companyId },
        ],
      },
      orderBy: { name: 'asc' },
      select: { id: true, name: true, isSystem: true },
    });
    return rows;
  }
}
