import type { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import request from 'supertest';
import { runSeed } from '../../prisma/seed/run.js';
import { Permission, SystemRole } from '../../src/common/auth/permissions.js';
import type { PrismaClient } from '../../src/generated/prisma/client.js';
import { OutboxHandlerRegistry } from '../../src/infra/outbox/outbox-handler.registry.js';
import { PrismaService } from '../../src/infra/prisma/prisma.service.js';
import { StaffInvitationMailHandler } from '../../src/modules/rbac/jobs/staff-invitation-mail.handler.js';
import {
  type CapturedMail,
  createAccount,
  createApp,
  PASSWORD,
  refreshCookie,
} from '../auth/helpers.js';
import { createTestPrisma, createVenue, uid } from '../db/helpers.js';

describe('staff invitations and management (HTTP)', () => {
  let prisma: PrismaClient;
  let app: INestApplication;
  let mail: CapturedMail;
  let http: ReturnType<typeof request>;
  let admin: { id: string; email: string };
  let company: { id: string };
  let theater: { id: string };
  let owner: { id: string; email: string };
  let ownerToken: string;
  const invitationIds: string[] = [];

  const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });
  const login = async (email: string, password = PASSWORD) =>
    http.post('/v1/auth/login').send({ email, password });
  const tokenFor = async (email: string): Promise<string> =>
    (await login(email)).body.data.accessToken;

  let maintenanceRoleId: string;
  const email = () => `staff-${uid()}@test.local`;
  const invite = (body: object, token = ownerToken) =>
    http.post('/v1/admin/staff-invitations').set(bearer(token)).send(body);
  const inviteOk = async (body: Record<string, unknown> = {}) => {
    const res = await invite({
      email: email(),
      roleId: maintenanceRoleId,
      ...body,
    }).expect(201);
    invitationIds.push(res.body.data.id);
    return res.body.data.id as string;
  };

  beforeAll(async () => {
    prisma = createTestPrisma();
    await runSeed(prisma, {
      adminEmail: process.env['SEED_ADMIN_EMAIL']!,
      adminPassword: process.env['SEED_ADMIN_PASSWORD']!,
    });
    ({ app, mail } = await createApp());
    await app.listen(0);
    http = request(app.getHttpServer());

    admin = await createAccount(prisma, 'SUPER_ADMIN');
    const venue = await createVenue(prisma, admin.id);
    company = venue.company;
    theater = venue.theater;
    owner = await createAccount(prisma, 'STAFF', {
      companyId: company.id,
      isOwner: true,
    });
    ownerToken = await tokenFor(owner.email);
    maintenanceRoleId = (
      await prisma.role.findFirstOrThrow({
        where: { name: SystemRole.MaintenanceStaff, companyId: null },
      })
    ).id;
  });

  afterAll(async () => {
    await prisma.outboxEvent.deleteMany({
      where: { type: 'staff.invitation_requested' },
    });
    await app.close();
    await prisma.$disconnect();
  });

  const deliver = async (
    invitationId: string,
    n = 0,
  ): Promise<string | undefined> => {
    const events = await prisma.outboxEvent.findMany({
      where: { type: 'staff.invitation_requested', aggregateId: invitationId },
      orderBy: { createdAt: 'asc' },
    });
    const event = events[n]!;
    mail.sent.length = 0;
    await new StaffInvitationMailHandler(
      app.get(ConfigService),
      app.get(OutboxHandlerRegistry),
      app.get(PrismaService),
      mail,
    ).handle({
      id: event.id,
      type: event.type,
      aggregateId: event.aggregateId,
      data: (event.payload as { data: Record<string, unknown> }).data,
      attempts: 0,
    });
    return /token=([\w-]+)/.exec(mail.sent[0]?.text ?? '')?.[1];
  };

  const accept = (token: string | undefined, body: object = {}) =>
    http
      .post(`/v1/auth/invitations/${token}/accept`)
      .send({ fullName: 'Meera Shah', password: PASSWORD, ...body });

  it('invites, emails a link, and the invitee accepts and logs in with the role', async () => {
    const to = email();
    const id = await inviteOk({
      email: to.toUpperCase(),
      theaterIds: [theater.id],
    });

    const event = await prisma.outboxEvent.findFirstOrThrow({
      where: { type: 'staff.invitation_requested', aggregateId: id },
    });
    expect(JSON.stringify(event.payload)).not.toContain('token');
    const stored = await prisma.staffInvitation.findUniqueOrThrow({
      where: { id },
    });
    expect(stored).toMatchObject({ email: to, tokenHash: null });

    const token = await deliver(id);
    expect(mail.sent).toHaveLength(1);
    expect(mail.sent[0]!.to).toBe(to);
    expect(token).toBeDefined();

    await accept(token, { phone: '9876543210' }).expect(204);
    const session = await login(to).then((r) => {
      expect(r.status).toBe(200);
      return r.body.data;
    });
    expect(session.user).toMatchObject({
      kind: 'STAFF',
      companyId: company.id,
      fullName: 'Meera Shah',
    });

    const me = await http
      .get('/v1/auth/me')
      .set(bearer(session.accessToken))
      .expect(200);
    expect(me.body.data.isOwner).toBe(false);
    expect(me.body.data.employeeId).toBe(`bmt_${session.user.id}`);
    expect(me.body.data.permissions).not.toContain(Permission.StaffManage);
    expect(me.body.data.permissions).toContain(Permission.TheaterRead);

    const staff = await prisma.companyStaff.findUniqueOrThrow({
      where: { userId: session.user.id },
      include: { theaters: true },
    });
    expect(staff.theaters.map((t) => t.theaterId)).toEqual([theater.id]);
    expect(
      await prisma.auditLog.count({
        where: {
          companyId: company.id,
          action: { in: ['staff.invited', 'staff.invitation_accepted'] },
          entityId: { in: [id, staff.id] },
        },
      }),
    ).toBe(2);

    // The link works once.
    const again = await accept(token).expect(422);
    expect(again.body.code).toBe('LINK_INVALID');
  });

  it('keeps an employee ID the company gave and refuses a duplicate in the company', async () => {
    const employeeId = `EMP-${uid()}`;
    const id = await inviteOk({ employeeId: `  ${employeeId} ` });
    await accept(await deliver(id)).expect(204);
    const row = await prisma.companyStaff.findFirstOrThrow({
      where: { companyId: company.id, employeeId },
    });
    expect(row.employeeId).toBe(employeeId);

    const taken = await invite({
      email: email(),
      roleId: maintenanceRoleId,
      employeeId,
    }).expect(409);
    expect(taken.body.code).toBe('EMPLOYEE_ID_TAKEN');

    // A pending invitation holds its employee ID too.
    const pendingId = `EMP-${uid()}`;
    await inviteOk({ employeeId: pendingId });
    const second = await invite({
      email: email(),
      roleId: maintenanceRoleId,
      employeeId: pendingId,
    }).expect(409);
    expect(second.body.code).toBe('EMPLOYEE_ID_TAKEN');
  });

  it('rejects bad input: taken email, pending invite, owner role, foreign theater, unknown fields', async () => {
    const existing = await createAccount(prisma, 'CLIENT');
    const emailTaken = await invite({
      email: existing.email,
      roleId: maintenanceRoleId,
    }).expect(409);
    expect(emailTaken.body.code).toBe('EMAIL_TAKEN');

    const to = email();
    await inviteOk({ email: to });
    const pending = await invite({
      email: to,
      roleId: maintenanceRoleId,
    }).expect(409);
    expect(pending.body.code).toBe('INVALID_STATE_TRANSITION');

    const ownerRole = await prisma.role.findFirstOrThrow({
      where: { name: SystemRole.CompanyOwner, companyId: null },
    });
    const asOwner = await invite({
      email: email(),
      roleId: ownerRole.id,
    }).expect(422);
    expect(asOwner.body.errors[0].field).toBe('roleId');

    const other = await createVenue(prisma, admin.id);
    const foreign = await invite({
      email: email(),
      roleId: maintenanceRoleId,
      theaterIds: [other.theater.id],
    }).expect(422);
    expect(foreign.body.errors[0].field).toBe('theaterIds');

    const bad = await invite({
      email: 'nope',
      roleId: 'x',
      employeeId: 'has space',
      extra: true,
    }).expect(422);
    expect(
      (bad.body.errors as { field: string }[]).map((e) => e.field),
    ).toEqual(
      expect.arrayContaining(['email', 'roleId', 'employeeId', 'extra']),
    );
  });

  it('resends: the new link works and the old one stops', async () => {
    const id = await inviteOk();
    const first = await deliver(id, 0);
    await http
      .post(`/v1/admin/staff-invitations/${id}/resend`)
      .set(bearer(ownerToken))
      .expect(202);
    const second = await deliver(id, 1);
    expect(second).toBeDefined();
    expect(second).not.toBe(first);

    expect((await accept(first)).body.code).toBe('LINK_INVALID');
    await accept(second).expect(204);

    const done = await http
      .post(`/v1/admin/staff-invitations/${id}/resend`)
      .set(bearer(ownerToken))
      .expect(409);
    expect(done.body.code).toBe('INVALID_STATE_TRANSITION');
  });

  it('refuses an expired link and an unknown token', async () => {
    const id = await inviteOk();
    const token = await deliver(id);
    await prisma.staffInvitation.update({
      where: { id },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    expect((await accept(token).expect(422)).body.code).toBe('LINK_INVALID');
    expect((await accept('nonsense').expect(422)).body.code).toBe(
      'LINK_INVALID',
    );
    expect(
      await prisma.user.count({ where: { email: { startsWith: 'nobody' } } }),
    ).toBe(0);
  });

  it('lists staff and invitations with filters and one page shape', async () => {
    const id = await inviteOk();
    const staff = await http
      .get('/v1/admin/staff?limit=1')
      .set(bearer(ownerToken))
      .expect(200);
    expect(staff.body.data.items).toHaveLength(1);
    expect(staff.body.data.page).toHaveProperty('hasMore');
    expect(staff.body.data.items[0]).toMatchObject({
      role: { name: expect.any(String) },
      status: 'ACTIVE',
    });
    expect(JSON.stringify(staff.body)).not.toMatch(/password/i);

    const owners = await http
      .get(`/v1/admin/staff?q=${owner.email.slice(0, 12)}`)
      .set(bearer(ownerToken))
      .expect(200);
    expect(
      owners.body.data.items.map((s: { isOwner: boolean }) => s.isOwner),
    ).toContain(true);

    const pending = await http
      .get('/v1/admin/staff-invitations?status=PENDING')
      .set(bearer(ownerToken))
      .expect(200);
    const found = pending.body.data.items.find(
      (i: { id: string }) => i.id === id,
    );
    expect(found).toMatchObject({
      status: 'PENDING',
      role: { name: SystemRole.MaintenanceStaff },
    });
    expect(JSON.stringify(pending.body)).not.toMatch(/tokenHash/);

    const roles = await http
      .get('/v1/admin/staff/roles')
      .set(bearer(ownerToken))
      .expect(200);
    const names = (roles.body.data as { name: string }[]).map((r) => r.name);
    expect(names).toContain(SystemRole.MaintenanceStaff);
    expect(names).not.toContain(SystemRole.CompanyOwner);
  });

  describe('managing existing staff', () => {
    const hire = async (extra: Record<string, unknown> = {}) => {
      const to = email();
      const id = await inviteOk({ email: to, ...extra });
      await accept(await deliver(id)).expect(204);
      const user = await prisma.user.findUniqueOrThrow({
        where: { email: to },
        include: { staff: true },
      });
      return { email: to, userId: user.id, staffId: user.staff!.id };
    };
    const ownerRoleId = async () =>
      (
        await prisma.role.findFirstOrThrow({
          where: { name: SystemRole.CompanyOwner, companyId: null },
        })
      ).id;

    it('changes role, theaters and employee ID, and the new permissions apply at once', async () => {
      const person = await hire();
      const token = await tokenFor(person.email);
      const meBefore = await http.get('/v1/auth/me').set(bearer(token));
      expect(meBefore.body.data.permissions).not.toContain(
        Permission.StaffManage,
      );

      // Another seeded role with more permissions: make a company role.
      const role = await prisma.role.create({
        data: { name: `Manager ${uid()}`, companyId: company.id },
      });
      const perm = await prisma.permission.findUniqueOrThrow({
        where: { code: Permission.StaffManage },
      });
      await prisma.rolePermission.create({
        data: { roleId: role.id, permissionId: perm.id },
      });

      const newId = `EMP-${uid()}`;
      await http
        .patch(`/v1/admin/staff/${person.staffId}`)
        .set(bearer(ownerToken))
        .send({ roleId: role.id, theaterIds: [theater.id], employeeId: newId })
        .expect(204);

      const meAfter = await http.get('/v1/auth/me').set(bearer(token));
      expect(meAfter.body.data).toMatchObject({
        permissions: [Permission.StaffManage],
        employeeId: newId,
      });
      const audit = await prisma.auditLog.findFirstOrThrow({
        where: { entityId: person.staffId, action: 'staff.updated' },
      });
      expect(audit.before).toMatchObject({ theaterIds: [] });
      expect(audit.after).toMatchObject({ roleId: role.id });

      await http
        .patch(`/v1/admin/staff/${person.staffId}`)
        .set(bearer(ownerToken))
        .send({ theaterIds: [] })
        .expect(204);
      expect(
        await prisma.staffTheater.count({ where: { staffId: person.staffId } }),
      ).toBe(0);
    });

    it('refuses an empty change, the owner role, a taken employee ID and the owner as target', async () => {
      const person = await hire();
      const patch = (id: string, body: object) =>
        http.patch(`/v1/admin/staff/${id}`).set(bearer(ownerToken)).send(body);

      expect((await patch(person.staffId, {}).expect(422)).body.code).toBe(
        'VALIDATION_FAILED',
      );
      await patch(person.staffId, { roleId: await ownerRoleId() }).expect(422);

      const other = await hire();
      const used = (
        await prisma.companyStaff.findUniqueOrThrow({
          where: { id: other.staffId },
        })
      ).employeeId;
      expect(
        (await patch(person.staffId, { employeeId: used }).expect(409)).body
          .code,
      ).toBe('EMPLOYEE_ID_TAKEN');

      const ownerStaff = await prisma.companyStaff.findUniqueOrThrow({
        where: { userId: owner.id },
      });
      expect(
        (await patch(ownerStaff.id, { employeeId: 'X-1' }).expect(409)).body
          .code,
      ).toBe('INVALID_STATE_TRANSITION');
    });

    it('deactivates (blocking the account at once) and reactivates', async () => {
      const person = await hire();
      const session = await login(person.email);
      const refresh = refreshCookie(session)!;
      const token = session.body.data.accessToken as string;
      await http.get('/v1/auth/me').set(bearer(token)).expect(200);

      await http
        .delete(`/v1/admin/staff/${person.staffId}`)
        .set(bearer(ownerToken))
        .expect(204);

      // No permissions now, no new login, no refresh.
      const me = await http.get('/v1/auth/me').set(bearer(token)).expect(200);
      expect(me.body.data.permissions).toEqual([]);
      expect((await login(person.email)).status).toBe(403);
      await http
        .post('/v1/auth/refresh')
        .set('Cookie', `refresh_token=${refresh.value}`)
        .expect(401);

      const listed = await http
        .get('/v1/admin/staff?status=DEACTIVATED&limit=100')
        .set(bearer(ownerToken))
        .expect(200);
      expect(listed.body.data.items.map((s: { id: string }) => s.id)).toContain(
        person.staffId,
      );

      await http
        .delete(`/v1/admin/staff/${person.staffId}`)
        .set(bearer(ownerToken))
        .expect(409);

      await http
        .post(`/v1/admin/staff/${person.staffId}/reactivation`)
        .set(bearer(ownerToken))
        .expect(204);
      expect((await login(person.email)).status).toBe(200);
      await http
        .post(`/v1/admin/staff/${person.staffId}/reactivation`)
        .set(bearer(ownerToken))
        .expect(409);
    });

    it('does not let anyone deactivate the owner or themselves', async () => {
      const ownerStaff = await prisma.companyStaff.findUniqueOrThrow({
        where: { userId: owner.id },
      });
      await http
        .delete(`/v1/admin/staff/${ownerStaff.id}`)
        .set(bearer(ownerToken))
        .expect(409);

      // A manager cannot deactivate themselves.
      const person = await hire();
      const role = await prisma.role.create({
        data: { name: `Self ${uid()}`, companyId: company.id },
      });
      const perm = await prisma.permission.findUniqueOrThrow({
        where: { code: Permission.StaffManage },
      });
      await prisma.rolePermission.create({
        data: { roleId: role.id, permissionId: perm.id },
      });
      await prisma.companyStaff.update({
        where: { id: person.staffId },
        data: { roleId: role.id },
      });
      const res = await http
        .delete(`/v1/admin/staff/${person.staffId}`)
        .set(bearer(await tokenFor(person.email)))
        .expect(409);
      expect(res.body.code).toBe('INVALID_STATE_TRANSITION');
    });
  });

  it('is permission-gated and isolated per company', async () => {
    // Maintenance staff hold neither staff.read nor staff.manage.
    const worker = await createAccount(prisma, 'STAFF', {
      companyId: company.id,
      roleName: SystemRole.MaintenanceStaff,
    });
    const workerToken = await tokenFor(worker.email);
    await http.get('/v1/admin/staff').set(bearer(workerToken)).expect(403);
    await http
      .get('/v1/admin/staff-invitations')
      .set(bearer(workerToken))
      .expect(403);
    await invite(
      { email: email(), roleId: maintenanceRoleId },
      workerToken,
    ).expect(403);
    await http.get('/v1/admin/staff').expect(401);

    // Another company's owner sees none of company A's people and gets 404 for its ids.
    const other = await createVenue(prisma, admin.id);
    const otherOwner = await createAccount(prisma, 'STAFF', {
      companyId: other.company.id,
      isOwner: true,
    });
    const otherToken = await tokenFor(otherOwner.email);

    const person = await prisma.companyStaff.findFirstOrThrow({
      where: { companyId: company.id, isOwner: false },
    });
    const invitationId = await inviteOk();

    const theirStaff = await http
      .get('/v1/admin/staff?limit=100')
      .set(bearer(otherToken))
      .expect(200);
    expect(
      theirStaff.body.data.items.map((s: { id: string }) => s.id),
    ).not.toContain(person.id);

    await http
      .patch(`/v1/admin/staff/${person.id}`)
      .set(bearer(otherToken))
      .send({ theaterIds: [] })
      .expect(404);
    await http
      .delete(`/v1/admin/staff/${person.id}`)
      .set(bearer(otherToken))
      .expect(404);
    await http
      .post(`/v1/admin/staff/${person.id}/reactivation`)
      .set(bearer(otherToken))
      .expect(404);
    await http
      .post(`/v1/admin/staff-invitations/${invitationId}/resend`)
      .set(bearer(otherToken))
      .expect(404);
    // Company B cannot use company A's theater or role either.
    const aRole = await prisma.role.create({
      data: { name: `A only ${uid()}`, companyId: company.id },
    });
    await invite({ email: email(), roleId: aRole.id }, otherToken).expect(422);

    // The super admin acts on a company through the header.
    const adminToken = await tokenFor(admin.email);
    const asAdmin = await http
      .get('/v1/admin/staff')
      .set(bearer(adminToken))
      .set('X-Company-Id', company.id)
      .expect(200);
    expect(asAdmin.body.data.items.length).toBeGreaterThan(0);
  });
});
