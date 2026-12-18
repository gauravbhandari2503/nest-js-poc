import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { runSeed } from '../../prisma/seed/run.js';
import { SystemRole } from '../../src/common/auth/permissions.js';
import type { PrismaClient } from '../../src/generated/prisma/client.js';
import {
  createAccount,
  createApp,
  createTenant,
  PASSWORD,
} from '../auth/helpers.js';
import { createTestPrisma, uid } from '../db/helpers.js';

describe('memberships: plans, opt-in and opt-out (HTTP)', () => {
  let prisma: PrismaClient;
  let app: INestApplication;
  let http: ReturnType<typeof request>;
  let admin: { id: string; email: string };
  let company: { id: string; name: string };
  let otherCompany: { id: string };
  let platform: ReturnType<typeof as>;
  let owner: ReturnType<typeof as>;
  let otherOwner: ReturnType<typeof as>;
  let maintenance: ReturnType<typeof as>;
  let client: ReturnType<typeof as>;

  const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });
  const tokenFor = async (email: string): Promise<string> =>
    (await http.post('/v1/auth/login').send({ email, password: PASSWORD })).body
      .data.accessToken;
  const as = (token: string) => ({
    get: (url: string) => http.get(url).set(bearer(token)),
    post: (url: string) => http.post(url).set(bearer(token)),
    put: (url: string) => http.put(url).set(bearer(token)),
    patch: (url: string) => http.patch(url).set(bearer(token)),
    delete: (url: string) => http.delete(url).set(bearer(token)),
  });
  const auditRows = (entityId: string, action: string) =>
    prisma.auditLog.findMany({ where: { entityId, action } });

  const planBody = (overrides: Record<string, unknown> = {}) => ({
    name: `Gold ${uid()}`,
    durationDays: 365,
    discountBps: 1000,
    benefits: '10% off every ticket',
    suggestedPrice: 99900,
    ...overrides,
  });
  const newPlan = async (overrides: Record<string, unknown> = {}) =>
    (
      await platform
        .post('/v1/platform/membership-plans')
        .send(planBody(overrides))
        .expect(201)
    ).body.data as { id: string; name: string };

  const offerUrl = (planId: string) =>
    `/v1/admin/company/membership-offers/${planId}`;
  const optIn = (who: ReturnType<typeof as>, planId: string, price = 79900) =>
    who.put(offerUrl(planId)).send({ price });
  const requestOptOut = (
    who: ReturnType<typeof as>,
    planId: string,
    body: Record<string, unknown> = {},
  ) => who.post(`${offerUrl(planId)}/opt-out-requests`).send(body);
  const pendingRequestOf = async (planId: string, companyId = company.id) =>
    prisma.membershipOptOutRequest.findFirstOrThrow({
      where: { companyId, status: 'PENDING', offer: { planId } },
    });

  beforeAll(async () => {
    prisma = createTestPrisma();
    await runSeed(prisma, {
      adminEmail: process.env['SEED_ADMIN_EMAIL']!,
      adminPassword: process.env['SEED_ADMIN_PASSWORD']!,
    });
    ({ app } = await createApp());
    await app.listen(0);
    http = request(app.getHttpServer());
    admin = await createAccount(prisma, 'SUPER_ADMIN');
    platform = as(await tokenFor(admin.email));
    company = await createTenant(prisma, admin.id);
    otherCompany = await createTenant(prisma, admin.id);
    const ownerOf = async (companyId: string) =>
      as(
        await tokenFor(
          (await createAccount(prisma, 'STAFF', { companyId, isOwner: true }))
            .email,
        ),
      );
    owner = await ownerOf(company.id);
    otherOwner = await ownerOf(otherCompany.id);
    maintenance = as(
      await tokenFor(
        (
          await createAccount(prisma, 'STAFF', {
            companyId: company.id,
            roleName: SystemRole.MaintenanceStaff,
          })
        ).email,
      ),
    );
    client = as(await tokenFor((await createAccount(prisma, 'CLIENT')).email));
  });

  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });

  describe('platform: plan templates', () => {
    it('creates a plan with an audit entry', async () => {
      const body = planBody();
      const res = await platform
        .post('/v1/platform/membership-plans')
        .send({ ...body, name: `  ${body.name} ` })
        .expect(201);
      expect(res.body.data).toMatchObject({ ...body, isActive: true });
      const [entry] = await auditRows(
        res.body.data.id,
        'membership_plan.created',
      );
      expect(entry).toMatchObject({ companyId: null, module: 'memberships' });
    });

    it('validates the fields and rejects unknown ones', async () => {
      const bad = await platform
        .post('/v1/platform/membership-plans')
        .send({
          name: '',
          durationDays: 0,
          discountBps: 10001,
          benefits: 'x',
          suggestedPrice: -1,
          extra: 1,
        })
        .expect(422);
      expect(
        (bad.body.errors as { field: string }[]).map((e) => e.field),
      ).toEqual(
        expect.arrayContaining([
          'name',
          'durationDays',
          'discountBps',
          'suggestedPrice',
          'extra',
        ]),
      );
    });

    it('refuses a duplicate name, ignoring case', async () => {
      const plan = await newPlan();
      const dup = await platform
        .post('/v1/platform/membership-plans')
        .send(planBody({ name: plan.name.toUpperCase() }))
        .expect(409);
      expect(dup.body.code).toBe('MEMBERSHIP_PLAN_EXISTS');
    });

    it('lists by name with filters and keyset paging, and gets by id', async () => {
      const token = uid();
      const a = await newPlan({ name: `Tier ${token} A` });
      const b = await newPlan({ name: `Tier ${token} B` });
      const c = await newPlan({ name: `Tier ${token} C` });
      await platform
        .patch(`/v1/platform/membership-plans/${c.id}`)
        .send({ isActive: false })
        .expect(200);

      const first = await platform
        .get(`/v1/platform/membership-plans?q=${token}&limit=2`)
        .expect(200);
      expect(first.body.data.items.map((p: { id: string }) => p.id)).toEqual([
        a.id,
        b.id,
      ]);
      expect(first.body.data.page.hasMore).toBe(true);
      const second = await platform
        .get(
          `/v1/platform/membership-plans?q=${token}&limit=2&cursor=${first.body.data.page.nextCursor}`,
        )
        .expect(200);
      expect(second.body.data.items.map((p: { id: string }) => p.id)).toEqual([
        c.id,
      ]);
      const active = await platform
        .get(`/v1/platform/membership-plans?q=${token}&isActive=true`)
        .expect(200);
      expect(active.body.data.items).toHaveLength(2);

      const one = await platform
        .get(`/v1/platform/membership-plans/${a.id}`)
        .expect(200);
      expect(one.body.data.id).toBe(a.id);
      await platform
        .get(
          '/v1/platform/membership-plans/0194d0a0-0000-7000-8000-0000000000ff',
        )
        .expect(404);
    });

    it('edits fields, logs before and after, and does nothing when no value differs', async () => {
      const plan = await newPlan();
      const res = await platform
        .patch(`/v1/platform/membership-plans/${plan.id}`)
        .send({ discountBps: 1500, benefits: ' More ' })
        .expect(200);
      expect(res.body.data).toMatchObject({
        discountBps: 1500,
        benefits: 'More',
      });
      const [entry] = await auditRows(plan.id, 'membership_plan.updated');
      expect(entry?.before).toMatchObject({ discountBps: 1000 });
      expect(entry?.after).toMatchObject({ discountBps: 1500 });

      await platform
        .patch(`/v1/platform/membership-plans/${plan.id}`)
        .send({ discountBps: 1500 })
        .expect(200);
      expect(await auditRows(plan.id, 'membership_plan.updated')).toHaveLength(
        1,
      );
      await platform
        .patch(`/v1/platform/membership-plans/${plan.id}`)
        .send({})
        .expect(422);
      const other = await newPlan();
      const clash = await platform
        .patch(`/v1/platform/membership-plans/${other.id}`)
        .send({ name: plan.name.toLowerCase() })
        .expect(409);
      expect(clash.body.code).toBe('MEMBERSHIP_PLAN_EXISTS');
    });

    it('is for the super admin only', async () => {
      await owner.get('/v1/platform/membership-plans').expect(403);
      await client
        .post('/v1/platform/membership-plans')
        .send(planBody())
        .expect(403);
      await http.get('/v1/platform/membership-plans').expect(401);
    });
  });

  describe('owner: opting in, price and the on/off switch', () => {
    it('sees a plan with no offer, opts in with its own price, and changes it later', async () => {
      const plan = await newPlan();
      const before = await owner.get(offerUrl(plan.id)).expect(200);
      expect(before.body.data).toMatchObject({
        plan: { id: plan.id, suggestedPrice: 99900 },
        offer: null,
        optOutRequest: null,
      });

      const res = await optIn(owner, plan.id, 79900).expect(200);
      expect(res.body.data.offer).toMatchObject({
        price: 79900,
        state: 'ACTIVE',
        terminatedAt: null,
      });
      const offerId = res.body.data.offer.id;
      const [entry] = await auditRows(offerId, 'membership_offer.opted_in');
      expect(entry).toMatchObject({ companyId: company.id });

      const repriced = await optIn(owner, plan.id, 85000).expect(200);
      expect(repriced.body.data.offer).toMatchObject({
        id: offerId,
        price: 85000,
      });
      const [change] = await auditRows(
        offerId,
        'membership_offer.price_changed',
      );
      expect(change?.before).toMatchObject({ price: 79900 });

      // Same price again: nothing written.
      await optIn(owner, plan.id, 85000).expect(200);
      expect(
        await auditRows(offerId, 'membership_offer.price_changed'),
      ).toHaveLength(1);
    });

    it('validates the price and the plan', async () => {
      const plan = await newPlan();
      await owner.put(offerUrl(plan.id)).send({ price: -5 }).expect(422);
      await owner.put(offerUrl(plan.id)).send({ price: 1.5 }).expect(422);
      await owner.put(offerUrl(plan.id)).send({}).expect(422);
      await owner
        .put(offerUrl('0194d0a0-0000-7000-8000-0000000000ff'))
        .send({ price: 100 })
        .expect(404);
      await owner.put(offerUrl('not-a-uuid')).send({ price: 100 }).expect(422);
    });

    it('lists active plans, keeps a retired plan only for companies that already opted in', async () => {
      const token = uid();
      const kept = await newPlan({ name: `Keep ${token}` });
      const hidden = await newPlan({ name: `Hide ${token}` });
      await optIn(owner, kept.id).expect(200);
      for (const plan of [kept, hidden]) {
        await platform
          .patch(`/v1/platform/membership-plans/${plan.id}`)
          .send({ isActive: false })
          .expect(200);
      }
      const ids = async (who: ReturnType<typeof as>) => {
        const found: string[] = [];
        let cursor = '';
        do {
          const res = await who
            .get(`/v1/admin/company/membership-offers?limit=100${cursor}`)
            .expect(200);
          found.push(
            ...res.body.data.items.map(
              (i: { plan: { id: string } }) => i.plan.id,
            ),
          );
          cursor = res.body.data.page.nextCursor
            ? `&cursor=${res.body.data.page.nextCursor}`
            : '';
        } while (cursor);
        return found;
      };
      const mine = await ids(owner);
      expect(mine).toContain(kept.id);
      expect(mine).not.toContain(hidden.id);
      expect(await ids(otherOwner)).not.toContain(kept.id);
      await otherOwner.get(offerUrl(kept.id)).expect(404);
      await owner.get(offerUrl(hidden.id)).expect(404);
    });

    it('cannot opt in to a plan the super admin retired, but can reprice an existing offer', async () => {
      const plan = await newPlan();
      await optIn(owner, plan.id, 70000).expect(200);
      await platform
        .patch(`/v1/platform/membership-plans/${plan.id}`)
        .send({ isActive: false })
        .expect(200);
      await optIn(owner, plan.id, 72000).expect(200);

      const retired = await newPlan();
      await platform
        .patch(`/v1/platform/membership-plans/${retired.id}`)
        .send({ isActive: false })
        .expect(200);
      const res = await optIn(owner, retired.id).expect(409);
      expect(res.body.code).toBe('INVALID_STATE_TRANSITION');
    });

    it('switches the offer off and on, audited, and a repeat does nothing', async () => {
      const plan = await newPlan();
      const offerId = (await optIn(owner, plan.id).expect(200)).body.data.offer
        .id;
      const off = await owner
        .patch(offerUrl(plan.id))
        .send({ isActive: false })
        .expect(200);
      expect(off.body.data.offer.state).toBe('INACTIVE');
      await owner
        .patch(offerUrl(plan.id))
        .send({ isActive: false })
        .expect(200);
      const on = await owner
        .patch(offerUrl(plan.id))
        .send({ isActive: true })
        .expect(200);
      expect(on.body.data.offer.state).toBe('ACTIVE');
      expect(
        await auditRows(offerId, 'membership_offer.deactivated'),
      ).toHaveLength(1);
      expect(
        await auditRows(offerId, 'membership_offer.activated'),
      ).toHaveLength(1);
      await owner
        .patch(offerUrl(plan.id))
        .send({ isActive: 'yes' })
        .expect(422);
    });

    it('cannot switch a plan it never opted in to', async () => {
      const plan = await newPlan();
      await owner
        .patch(offerUrl(plan.id))
        .send({ isActive: false })
        .expect(404);
    });

    it('has no way to leave a plan on its own', async () => {
      const plan = await newPlan();
      await optIn(owner, plan.id).expect(200);
      await owner.delete(offerUrl(plan.id)).expect(404);
      const after = await owner.get(offerUrl(plan.id)).expect(200);
      expect(after.body.data.offer.state).toBe('ACTIVE');
    });

    it('needs membership.manage: maintenance staff and customers are refused', async () => {
      const plan = await newPlan();
      await maintenance.get('/v1/admin/company/membership-offers').expect(403);
      await maintenance.put(offerUrl(plan.id)).send({ price: 1 }).expect(403);
      await maintenance
        .patch(offerUrl(plan.id))
        .send({ isActive: true })
        .expect(403);
      await requestOptOut(maintenance, plan.id).expect(403);
      await client.get('/v1/admin/company/membership-offers').expect(403);
      await http.get('/v1/admin/company/membership-offers').expect(401);
    });
  });

  describe('opt-out requests', () => {
    it('opting out takes a request: the owner asks, the super admin approves, the offer ends', async () => {
      const plan = await newPlan();
      const offerId = (await optIn(owner, plan.id).expect(200)).body.data.offer
        .id;

      const asked = await requestOptOut(owner, plan.id, {
        reason: '  Not selling memberships any more ',
      }).expect(201);
      expect(asked.body.data.optOutRequest).toMatchObject({
        status: 'PENDING',
        reason: 'Not selling memberships any more',
      });
      expect(asked.body.data.offer.state).toBe('ACTIVE');
      const request = await pendingRequestOf(plan.id);
      expect(
        await auditRows(request.id, 'membership_opt_out.requested'),
      ).toHaveLength(1);

      // The super admin sees it with the company and plan names.
      const list = await platform
        .get(
          `/v1/platform/membership-opt-out-requests?status=pending&companyId=${company.id}&limit=100`,
        )
        .expect(200);
      const row = list.body.data.items.find(
        (r: { id: string }) => r.id === request.id,
      );
      expect(row).toMatchObject({
        status: 'PENDING',
        company: { id: company.id, name: expect.any(String) },
        plan: { id: plan.id, name: plan.name },
        offerPrice: 79900,
        activeMembers: 0,
        reason: 'Not selling memberships any more',
      });

      await platform
        .post(`/v1/platform/membership-opt-out-requests/${request.id}/approval`)
        .send({ note: 'Agreed' })
        .expect(204);

      const after = await owner.get(offerUrl(plan.id)).expect(200);
      expect(after.body.data.offer).toMatchObject({
        id: offerId,
        state: 'TERMINATED',
      });
      expect(after.body.data.offer.terminatedAt).not.toBeNull();
      expect(after.body.data.optOutRequest).toMatchObject({
        status: 'APPROVED',
        decisionNote: 'Agreed',
      });
      const [entry] = await auditRows(
        request.id,
        'membership_opt_out.approved',
      );
      expect(entry).toMatchObject({ companyId: company.id });

      // Once out, the owner cannot switch it back on, but may opt in again.
      const switched = await owner
        .patch(offerUrl(plan.id))
        .send({ isActive: true })
        .expect(409);
      expect(switched.body.code).toBe('INVALID_STATE_TRANSITION');
      await requestOptOut(owner, plan.id).expect(409);

      const again = await optIn(owner, plan.id, 60000).expect(200);
      expect(again.body.data.offer).toMatchObject({
        id: offerId,
        price: 60000,
        state: 'ACTIVE',
        terminatedAt: null,
      });
      expect(
        await auditRows(offerId, 'membership_offer.opted_in_again'),
      ).toHaveLength(1);
      // ...and a fresh request is possible again.
      await requestOptOut(owner, plan.id).expect(201);
    });

    it('a rejected request leaves the offer as it was, and the owner may ask again', async () => {
      const plan = await newPlan();
      await optIn(owner, plan.id).expect(200);
      await owner
        .patch(offerUrl(plan.id))
        .send({ isActive: false })
        .expect(200);
      await requestOptOut(owner, plan.id).expect(201);
      const request = await pendingRequestOf(plan.id);
      await platform
        .post(
          `/v1/platform/membership-opt-out-requests/${request.id}/rejection`,
        )
        .send({ note: 'Contract runs to March' })
        .expect(204);

      const after = await owner.get(offerUrl(plan.id)).expect(200);
      expect(after.body.data.offer.state).toBe('INACTIVE');
      expect(after.body.data.optOutRequest).toMatchObject({
        status: 'REJECTED',
        decisionNote: 'Contract runs to March',
      });
      expect(
        await auditRows(request.id, 'membership_opt_out.rejected'),
      ).toHaveLength(1);
      await requestOptOut(owner, plan.id).expect(201);
    });

    it('allows one open request per plan, and needs an offer', async () => {
      const plan = await newPlan();
      await requestOptOut(owner, plan.id).expect(404);
      await optIn(owner, plan.id).expect(200);
      await requestOptOut(owner, plan.id).expect(201);
      const dup = await requestOptOut(owner, plan.id).expect(409);
      expect(dup.body.code).toBe('INVALID_STATE_TRANSITION');
      await requestOptOut(owner, plan.id, { reason: 'x'.repeat(1001) }).expect(
        422,
      );
    });

    it('two simultaneous requests: exactly one is recorded', async () => {
      const plan = await newPlan();
      await optIn(owner, plan.id).expect(200);
      const results = await Promise.all(
        Array.from({ length: 5 }, () => requestOptOut(owner, plan.id)),
      );
      const statuses = results.map((r) => r.status).sort();
      expect(statuses.filter((s) => s === 201)).toHaveLength(1);
      expect(statuses.filter((s) => s === 409)).toHaveLength(4);
      expect(
        await prisma.membershipOptOutRequest.count({
          where: { companyId: company.id, offer: { planId: plan.id } },
        }),
      ).toBe(1);
    });

    it('a request is decided once, even by simultaneous decisions', async () => {
      const plan = await newPlan();
      await optIn(owner, plan.id).expect(200);
      await requestOptOut(owner, plan.id).expect(201);
      const { id } = await pendingRequestOf(plan.id);
      const base = `/v1/platform/membership-opt-out-requests/${id}`;
      const results = await Promise.all([
        platform.post(`${base}/approval`).send({}),
        platform.post(`${base}/approval`).send({}),
        platform.post(`${base}/rejection`).send({}),
      ]);
      const statuses = results.map((r) => r.status).sort();
      expect(statuses).toEqual([204, 409, 409]);
      const decided = await prisma.membershipOptOutRequest.findUniqueOrThrow({
        where: { id },
      });
      expect(decided.status).not.toBe('PENDING');
      expect(decided.decidedBy).toBe(admin.id);
      const audits = await prisma.auditLog.count({
        where: { entityId: id, action: { startsWith: 'membership_opt_out.' } },
      });
      expect(audits).toBe(
        1 /* requested is logged under the same entity */ + 1,
      );
      await platform.post(`${base}/approval`).send({}).expect(409);
      await platform
        .post(
          '/v1/platform/membership-opt-out-requests/0194d0a0-0000-7000-8000-0000000000ff/approval',
        )
        .send({})
        .expect(404);
    });

    it('members who already bought keep their membership when an opt-out is approved', async () => {
      const plan = await newPlan();
      const offerId = (await optIn(owner, plan.id).expect(200)).body.data.offer
        .id;
      const customer = await createAccount(prisma, 'CLIENT');
      const membership = await prisma.customerMembership.create({
        data: {
          customerId: customer.id,
          companyId: company.id,
          offerId,
          status: 'ACTIVE',
          startsAt: new Date(Date.now() - 86_400_000),
          endsAt: new Date(Date.now() + 30 * 86_400_000),
          durationDays: 30,
          discountBps: 1000,
          pricePaid: 79900,
          taxAmount: 14382,
          membershipCommissionBps: 1000,
        },
      });
      await requestOptOut(owner, plan.id).expect(201);
      const { id } = await pendingRequestOf(plan.id);

      const list = await platform
        .get(
          `/v1/platform/membership-opt-out-requests?status=PENDING&companyId=${company.id}&limit=100`,
        )
        .expect(200);
      expect(
        list.body.data.items.find((r: { id: string }) => r.id === id)
          .activeMembers,
      ).toBe(1);

      await platform
        .post(`/v1/platform/membership-opt-out-requests/${id}/approval`)
        .send({})
        .expect(204);
      const kept = await prisma.customerMembership.findUniqueOrThrow({
        where: { id: membership.id },
      });
      expect(kept).toMatchObject({ status: 'ACTIVE', discountBps: 1000 });
    });

    it('lists the queue newest first with status and company filters, keyset paged', async () => {
      const plans = [await newPlan(), await newPlan(), await newPlan()];
      for (const plan of plans) {
        await optIn(otherOwner, plan.id).expect(200);
        await requestOptOut(otherOwner, plan.id).expect(201);
      }
      const ids = (
        await Promise.all(
          plans.map((p) => pendingRequestOf(p.id, otherCompany.id)),
        )
      )
        .sort((a, b) => b.id.localeCompare(a.id))
        .map((r) => r.id);

      const first = await platform
        .get(
          `/v1/platform/membership-opt-out-requests?companyId=${otherCompany.id}&status=PENDING&limit=2`,
        )
        .expect(200);
      expect(first.body.data.page.hasMore).toBe(true);
      const second = await platform
        .get(
          `/v1/platform/membership-opt-out-requests?companyId=${otherCompany.id}&status=PENDING&limit=2&cursor=${first.body.data.page.nextCursor}`,
        )
        .expect(200);
      const seen = [...first.body.data.items, ...second.body.data.items].map(
        (r: { id: string }) => r.id,
      );
      expect(new Set(seen).size).toBe(seen.length);
      expect(seen.length).toBeGreaterThanOrEqual(3);
      expect(ids.every((id) => seen.includes(id))).toBe(true);

      const none = await platform
        .get(
          `/v1/platform/membership-opt-out-requests?companyId=${otherCompany.id}&status=APPROVED`,
        )
        .expect(200);
      expect(none.body.data.items).toEqual([]);
      await platform
        .get('/v1/platform/membership-opt-out-requests?status=maybe')
        .expect(422);
    });

    it('only the super admin decides; owners and customers are refused', async () => {
      const plan = await newPlan();
      await optIn(owner, plan.id).expect(200);
      await requestOptOut(owner, plan.id).expect(201);
      const { id } = await pendingRequestOf(plan.id);
      const base = `/v1/platform/membership-opt-out-requests/${id}`;
      await owner.post(`${base}/approval`).send({}).expect(403);
      await owner.post(`${base}/rejection`).send({}).expect(403);
      await client.post(`${base}/approval`).send({}).expect(403);
      await owner.get('/v1/platform/membership-opt-out-requests').expect(403);
      await http.post(`${base}/approval`).send({}).expect(401);
    });

    it("companies are isolated: another company's request and offer are invisible and untouchable", async () => {
      const plan = await newPlan();
      await optIn(owner, plan.id).expect(200);
      await requestOptOut(owner, plan.id).expect(201);

      // The other company never opted in: it has no offer, no request, and cannot ask.
      const view = await otherOwner.get(offerUrl(plan.id)).expect(200);
      expect(view.body.data).toMatchObject({
        offer: null,
        optOutRequest: null,
      });
      await requestOptOut(otherOwner, plan.id).expect(404);
      await otherOwner
        .patch(offerUrl(plan.id))
        .send({ isActive: false })
        .expect(404);
      // Its own opt-in is separate from the first company's.
      const own = await optIn(otherOwner, plan.id, 50000).expect(200);
      expect(own.body.data.offer.price).toBe(50000);
      expect(own.body.data.optOutRequest).toBeNull();
      const mine = await owner.get(offerUrl(plan.id)).expect(200);
      expect(mine.body.data.offer.price).toBe(79900);
    });
  });
});
