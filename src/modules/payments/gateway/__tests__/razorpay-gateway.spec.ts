import { createHmac } from 'node:crypto';
import type { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DomainError } from '../../../../common/errors/domain-error.js';
import { RazorpayGateway } from '../razorpay-gateway.js';

const KEY_ID = 'rzp_test_unit';
const KEY_SECRET = 'unit-key-secret';
const WEBHOOK_SECRET = 'unit-webhook-secret';

const gateway = (over: Record<string, string | undefined> = {}) =>
  new RazorpayGateway(
    new ConfigService({
      PAYMENT_PROVIDER: 'razorpay',
      RAZORPAY_KEY_ID: KEY_ID,
      RAZORPAY_KEY_SECRET: KEY_SECRET,
      RAZORPAY_WEBHOOK_SECRET: WEBHOOK_SECRET,
      ...over,
    }) as never,
  );
const hmac = (secret: string, data: string) =>
  createHmac('sha256', secret).update(data).digest('hex');

describe('RazorpayGateway', () => {
  describe('checkout signature', () => {
    it('accepts HMAC-SHA256(order_id|payment_id) made with the key secret', () => {
      const signature = hmac(KEY_SECRET, 'order_1|pay_1');
      expect(
        gateway().verifyCheckout({
          orderId: 'order_1',
          paymentId: 'pay_1',
          signature,
        }),
      ).toBe(true);
    });

    it('rejects another payment or order, another secret, junk, and a missing secret', () => {
      const signature = hmac(KEY_SECRET, 'order_1|pay_1');
      const g = gateway();
      expect(
        g.verifyCheckout({ orderId: 'order_1', paymentId: 'pay_2', signature }),
      ).toBe(false);
      expect(
        g.verifyCheckout({ orderId: 'order_2', paymentId: 'pay_1', signature }),
      ).toBe(false);
      expect(
        g.verifyCheckout({
          orderId: 'order_1',
          paymentId: 'pay_1',
          signature: hmac('other', 'order_1|pay_1'),
        }),
      ).toBe(false);
      expect(
        g.verifyCheckout({
          orderId: 'order_1',
          paymentId: 'pay_1',
          signature: 'zz',
        }),
      ).toBe(false);
      expect(
        gateway({ RAZORPAY_KEY_SECRET: undefined }).verifyCheckout({
          orderId: 'order_1',
          paymentId: 'pay_1',
          signature,
        }),
      ).toBe(false);
    });
  });

  describe('webhook', () => {
    const body = (event: string, entity: object, order?: object) =>
      JSON.stringify({
        event,
        payload: {
          payment: { entity },
          ...(order ? { order: { entity: order } } : {}),
        },
      });
    const signed = (raw: string, over: Record<string, string> = {}) => ({
      rawBody: Buffer.from(raw),
      headers: {
        'x-razorpay-signature': hmac(WEBHOOK_SECRET, raw),
        'x-razorpay-event-id': 'evt_1',
        ...over,
      },
    });

    it('turns payment.captured into a success for the order', () => {
      const raw = body('payment.captured', {
        id: 'pay_1',
        order_id: 'order_1',
        amount: 23600,
      });
      expect(gateway().parseWebhook(signed(raw))).toEqual({
        eventId: 'evt_1',
        type: 'payment.succeeded',
        providerRef: 'order_1',
        amount: 23600,
      });
    });

    it('reads order.paid the same way', () => {
      const raw = body(
        'order.paid',
        { id: 'pay_1', order_id: 'order_1', amount: 500 },
        { id: 'order_1', amount: 500 },
      );
      expect(gateway().parseWebhook(signed(raw))).toMatchObject({
        type: 'payment.succeeded',
        providerRef: 'order_1',
        amount: 500,
      });
    });

    it('turns payment.failed into a failure with its reason', () => {
      const raw = body('payment.failed', {
        id: 'pay_1',
        order_id: 'order_1',
        amount: 500,
        error_description: 'Card declined',
      });
      expect(gateway().parseWebhook(signed(raw))).toMatchObject({
        type: 'payment.failed',
        reason: 'Card declined',
      });
    });

    it('accepts but ignores events we do not act on', () => {
      const raw = body('payment.authorized', {
        id: 'pay_1',
        order_id: 'order_1',
        amount: 500,
      });
      expect(gateway().parseWebhook(signed(raw))).toBeNull();
    });

    it('rejects a changed body, a wrong or missing signature, and a missing secret', () => {
      const raw = body('payment.captured', {
        id: 'pay_1',
        order_id: 'order_1',
        amount: 100,
      });
      const good = signed(raw);
      const tampered = {
        ...good,
        rawBody: Buffer.from(raw.replace('100', '999')),
      };
      for (const input of [
        tampered,
        signed(raw, { 'x-razorpay-signature': hmac('other', raw) }),
        signed(raw, { 'x-razorpay-signature': '' }),
        { ...good, rawBody: undefined },
      ]) {
        expect(() => gateway().parseWebhook(input)).toThrow(DomainError);
      }
      expect(() =>
        gateway({ RAZORPAY_WEBHOOK_SECRET: undefined }).parseWebhook(good),
      ).toThrow(DomainError);
    });

    it('needs the event id header', () => {
      const raw = body('payment.captured', {
        id: 'pay_1',
        order_id: 'order_1',
        amount: 100,
      });
      const input = signed(raw);
      delete (input.headers as Record<string, string>)['x-razorpay-event-id'];
      expect(() => gateway().parseWebhook(input)).toThrow(DomainError);
    });
  });

  describe('createOrder', () => {
    afterEach(() => vi.unstubAllGlobals());

    it('posts the amount, currency and receipt with basic auth, and returns the order id', async () => {
      const fetchMock = vi
        .fn()
        .mockResolvedValue(
          new Response(JSON.stringify({ id: 'order_abc' }), { status: 200 }),
        );
      vi.stubGlobal('fetch', fetchMock);

      const order = await gateway().createOrder({
        amount: 23600,
        currency: 'INR',
        receipt: 'BMT-K7Q2XM4D',
      });

      expect(order).toEqual({ providerRef: 'order_abc' });
      const [url, init] = fetchMock.mock.calls[0]!;
      expect(url).toBe('https://api.razorpay.com/v1/orders');
      expect(JSON.parse(init.body)).toEqual({
        amount: 23600,
        currency: 'INR',
        receipt: 'BMT-K7Q2XM4D',
      });
      expect(init.headers.authorization).toBe(
        `Basic ${Buffer.from(`${KEY_ID}:${KEY_SECRET}`).toString('base64')}`,
      );
    });

    it('throws (so the booking is released) when Razorpay refuses, without leaking the reply', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue(
          new Response('{"error":{"description":"Authentication failed"}}', {
            status: 401,
          }),
        ),
      );
      await expect(
        gateway().createOrder({ amount: 100, currency: 'INR', receipt: 'x' }),
      ).rejects.toThrow('Razorpay answered 401');
    });

    it('throws when the network fails or no keys are configured', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn().mockRejectedValue(new Error('network down')),
      );
      await expect(
        gateway().createOrder({ amount: 100, currency: 'INR', receipt: 'x' }),
      ).rejects.toThrow('network down');
      await expect(
        gateway({ RAZORPAY_KEY_ID: undefined }).createOrder({
          amount: 100,
          currency: 'INR',
          receipt: 'x',
        }),
      ).rejects.toThrow('not configured');
    });
  });

  describe('refund', () => {
    afterEach(() => vi.unstubAllGlobals());
    const json = (body: unknown, status = 200) =>
      new Response(JSON.stringify(body), { status });

    it('finds the captured payment of the order, then refunds it idempotently', async () => {
      const fetchMock = vi
        .fn()
        .mockResolvedValueOnce(
          json({
            items: [
              { id: 'pay_failed', status: 'failed' },
              { id: 'pay_ok', status: 'captured' },
            ],
          }),
        )
        .mockResolvedValueOnce(json({ id: 'rfnd_1' }));
      vi.stubGlobal('fetch', fetchMock);

      const refund = await gateway().refund({
        orderId: 'order_1',
        amount: 5000,
        idempotencyKey: 'refund-uuid-1',
      });

      expect(refund).toEqual({ providerRef: 'rfnd_1' });
      const [listUrl] = fetchMock.mock.calls[0]!;
      expect(listUrl).toBe(
        'https://api.razorpay.com/v1/orders/order_1/payments',
      );
      const [refundUrl, init] = fetchMock.mock.calls[1]!;
      expect(refundUrl).toBe(
        'https://api.razorpay.com/v1/payments/pay_ok/refund',
      );
      expect(init.method).toBe('POST');
      expect(init.headers['x-refund-idempotency']).toBe('refund-uuid-1');
      expect(init.headers.authorization).toMatch(/^Basic /);
      expect(JSON.parse(init.body)).toMatchObject({
        amount: 5000,
        speed: 'normal',
      });
    });

    it('fails, without calling the refund API, when no payment was captured', async () => {
      const fetchMock = vi
        .fn()
        .mockResolvedValue(
          json({ items: [{ id: 'pay_1', status: 'authorized' }] }),
        );
      vi.stubGlobal('fetch', fetchMock);
      await expect(
        gateway().refund({
          orderId: 'order_1',
          amount: 100,
          idempotencyKey: 'k',
        }),
      ).rejects.toThrow('no captured payment');
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('fails, so the caller retries, when Razorpay refuses the refund', async () => {
      vi.stubGlobal(
        'fetch',
        vi
          .fn()
          .mockResolvedValueOnce(
            json({ items: [{ id: 'pay_1', status: 'captured' }] }),
          )
          .mockResolvedValueOnce(json({ error: { description: 'busy' } }, 500)),
      );
      await expect(
        gateway().refund({
          orderId: 'order_1',
          amount: 100,
          idempotencyKey: 'k',
        }),
      ).rejects.toThrow('Razorpay answered 500');
    });
  });

  describe('the startup key check', () => {
    afterEach(() => vi.unstubAllGlobals());
    const logged = (g: RazorpayGateway) => {
      const log = {
        error: vi
          .spyOn((g as never as { logger: Logger }).logger, 'error')
          .mockImplementation(() => undefined),
        warn: vi
          .spyOn((g as never as { logger: Logger }).logger, 'warn')
          .mockImplementation(() => undefined),
        log: vi
          .spyOn((g as never as { logger: Logger }).logger, 'log')
          .mockImplementation(() => undefined),
      };
      return log;
    };

    it('says clearly that the keys were refused, and does not stop the app', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue(new Response('{}', { status: 401 })),
      );
      const g = gateway();
      const log = logged(g);
      await expect(g.checkKeys()).resolves.toBeUndefined();
      expect(log.error).toHaveBeenCalledWith(
        expect.stringContaining('REJECTED'),
      );
      expect(log.error).toHaveBeenCalledWith(expect.stringContaining(KEY_ID));
      expect(JSON.stringify(log.error.mock.calls)).not.toContain(KEY_SECRET);
    });

    it('is quiet about problems that are not the keys, and confirms good keys', async () => {
      const g = gateway();
      const log = logged(g);
      vi.stubGlobal(
        'fetch',
        vi
          .fn()
          .mockResolvedValue(new Response('{"items":[]}', { status: 200 })),
      );
      await g.checkKeys();
      expect(log.log).toHaveBeenCalledWith(expect.stringContaining('accepted'));
      expect(log.error).not.toHaveBeenCalled();

      vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));
      await expect(g.checkKeys()).resolves.toBeUndefined();
      expect(log.warn).toHaveBeenCalledWith(
        expect.stringContaining('Could not reach Razorpay'),
      );
      expect(log.error).not.toHaveBeenCalled();
    });

    it('starts in the background, and only when Razorpay is the configured provider', () => {
      const fetchMock = vi
        .fn()
        .mockResolvedValue(new Response('{}', { status: 200 }));
      vi.stubGlobal('fetch', fetchMock);
      gateway({ PAYMENT_PROVIDER: 'mock' }).onApplicationBootstrap();
      expect(fetchMock).not.toHaveBeenCalled();
      expect(gateway().onApplicationBootstrap()).toBeUndefined(); // returns at once, does not wait
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('warns when Razorpay is selected but no keys are set, without calling Razorpay', async () => {
      const fetchMock = vi.fn();
      vi.stubGlobal('fetch', fetchMock);
      const g = gateway({ RAZORPAY_KEY_ID: undefined });
      const log = logged(g);
      await g.checkKeys();
      expect(log.error).toHaveBeenCalledWith(
        expect.stringContaining('are not set'),
      );

      expect(fetchMock).not.toHaveBeenCalled();
    });
  });

  it('publishes only the key id', () => {
    expect(gateway().publicConfig()).toEqual({
      provider: 'razorpay',
      keyId: KEY_ID,
    });
    expect(JSON.stringify(gateway().publicConfig())).not.toContain(KEY_SECRET);
  });
});
