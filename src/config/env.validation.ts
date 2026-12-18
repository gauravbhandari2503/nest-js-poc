import { z } from 'zod';

export const envSchema = z
  .object({
    NODE_ENV: z
      .enum(['development', 'test', 'production'])
      .default('development'),
    PORT: z.coerce.number().int().positive().default(3000),
    LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
      .default('info'),
    FRONTEND_ORIGIN: z.url(),

    DATABASE_URL: z.string().min(1),
    // Connections each process keeps open at most. Postgres allows 100 in all by default: with
    // several API and worker processes (or many parallel test files) keep this small.
    DATABASE_POOL_MAX: z.coerce.number().int().min(1).max(100).default(10),
    REDIS_URL: z.string().min(1),

    JWT_ACCESS_SECRET: z.string().min(32),
    JWT_REFRESH_SECRET: z.string().min(32),
    JWT_ACCESS_TTL: z.string().default('15m'),
    JWT_REFRESH_TTL: z.string().default('7d'),

    THROTTLE_TTL_MS: z.coerce.number().int().positive().default(60_000),
    THROTTLE_LIMIT: z.coerce.number().int().positive().default(100),

    SMTP_HOST: z.string().min(1),
    SMTP_PORT: z.coerce.number().int().positive(),
    SMTP_USER: z.string().optional(),
    SMTP_PASSWORD: z.string().optional(),
    MAIL_FROM: z.string().min(1),

    // Read by prisma/seed.ts only; the app itself boots without them.
    SEED_ADMIN_EMAIL: z.email().optional(),
    SEED_ADMIN_PASSWORD: z.string().min(12).optional(),

    BOOKING_HOLD_MINUTES: z.coerce.number().int().positive().default(10),
    // Where uploads (movie posters and banners) are kept. `local` stores files on this
    // machine's disk and serves them from this backend: nothing else to run, meant for
    // development. `s3` uses S3 or any S3-compatible service (below); with `s3` and no keys
    // the app still runs and the upload routes answer 503.
    STORAGE_DRIVER: z.enum(['local', 's3']).default('s3'),
    LOCAL_STORAGE_DIR: z.string().min(1).default('./storage'),
    // How browsers reach this backend: the base of `local` upload and picture addresses.
    STORAGE_LOCAL_BASE_URL: z.url().optional(),
    S3_ENDPOINT: z.url().optional(),
    S3_REGION: z.string().min(1).default('us-east-1'),
    S3_BUCKET: z.string().min(1).default('bmt-media'),
    S3_ACCESS_KEY: z.string().min(1).optional(),
    S3_SECRET_KEY: z.string().min(1).optional(),
    // Where customers load files from. Defaults to `<S3_ENDPOINT>/<S3_BUCKET>`.
    S3_PUBLIC_BASE_URL: z.url().optional(),
    S3_FORCE_PATH_STYLE: z
      .enum(['true', 'false'])
      .default('true')
      .transform((v) => v === 'true'),

    // A customer can ask for a refund up to this many hours before the show starts.
    REFUND_CUTOFF_HOURS: z.coerce.number().int().min(0).default(4),
    SHOW_CLEANING_BUFFER_MINUTES: z.coerce.number().int().min(0).default(15),

    // `mock` plays the gateway for development and tests (and turns on the dev endpoint that
    // simulates paying); `razorpay` talks to Razorpay (test keys `rzp_test_...` or live ones).
    PAYMENT_PROVIDER: z.enum(['mock', 'razorpay']).default('mock'),
    // Signs and verifies the MOCK gateway's webhooks and checkout signatures.
    PAYMENT_WEBHOOK_SECRET: z
      .string()
      .min(16)
      .default('mock-webhook-secret-change-me'),
    RAZORPAY_KEY_ID: z.string().min(1).optional(),
    RAZORPAY_KEY_SECRET: z.string().min(1).optional(),
    // Dashboard > Webhooks. Without it the webhook route refuses everything; the customer's
    // checkout verification still confirms bookings.
    RAZORPAY_WEBHOOK_SECRET: z.string().min(1).optional(),
    // Signs ticket QR codes. Falls back to a value derived from the access-token secret.
    TICKET_QR_SECRET: z.string().min(32).optional(),
  })
  .superRefine((env, ctx) => {
    if (env.PAYMENT_PROVIDER !== 'razorpay') return;
    for (const key of ['RAZORPAY_KEY_ID', 'RAZORPAY_KEY_SECRET'] as const) {
      if (!env[key]) {
        ctx.addIssue({
          code: 'custom',
          path: [key],
          message: `required when PAYMENT_PROVIDER=razorpay`,
        });
      }
    }
  });

export type Env = z.infer<typeof envSchema>;

export function validateEnv(config: Record<string, unknown>): Env {
  const result = envSchema.safeParse(config);
  if (!result.success) {
    throw new Error(
      `Invalid environment variables:\n${z.prettifyError(result.error)}`,
    );
  }
  return result.data;
}
