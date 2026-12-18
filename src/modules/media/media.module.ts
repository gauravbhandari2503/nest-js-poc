import { Module } from '@nestjs/common';
import { PublicMediaController } from './controllers/public-media.controller.js';
import { LocalUploadService } from './services/local-upload.service.js';

/** Receives uploads for the local development store. Inert with `STORAGE_DRIVER=s3`. */
@Module({
  controllers: [PublicMediaController],
  providers: [LocalUploadService],
})
export class MediaModule {}
