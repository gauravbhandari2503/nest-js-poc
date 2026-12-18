import { Global, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../../config/env.validation.js';
import { LocalObjectStorage } from './local-object-storage.js';
import { ObjectStorage } from './object-storage.js';
import { S3ObjectStorage } from './s3-object-storage.js';

/**
 * Any module can inject `ObjectStorage`. `STORAGE_DRIVER` picks the disk (`local`, for
 * development) or S3. Tests replace it with an in-memory fake.
 */
@Global()
@Module({
  providers: [
    LocalObjectStorage,
    S3ObjectStorage,
    {
      provide: ObjectStorage,
      inject: [ConfigService, LocalObjectStorage, S3ObjectStorage],
      useFactory: (
        config: ConfigService<Env, true>,
        local: LocalObjectStorage,
        s3: S3ObjectStorage,
      ) =>
        config.get('STORAGE_DRIVER', { infer: true }) === 'local' ? local : s3,
    },
  ],
  exports: [ObjectStorage, LocalObjectStorage],
})
export class StorageModule {}
