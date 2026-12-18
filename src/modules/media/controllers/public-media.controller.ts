import { Controller, HttpCode, Put, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import { PublicApi } from '../../../common/auth/surfaces.js';
import { LocalUploadQueryDto } from '../dto/media.dto.js';
import { LocalUploadService } from '../services/local-upload.service.js';

@PublicApi()
@Controller('v1/public/media')
export class PublicMediaController {
  constructor(private readonly uploads: LocalUploadService) {}

  /**
   * Where a picture upload lands when `STORAGE_DRIVER=local` (development). No login: the
   * signed address in the query is the permission, and it is good for one file of one exact
   * size and type for ten minutes.
   */
  @Put('upload')
  @HttpCode(200)
  async upload(
    @Query() query: LocalUploadQueryDto,
    @Req() req: Request,
  ): Promise<{ stored: true }> {
    const length = req.headers['content-length'];
    await this.uploads.accept(
      query,
      {
        contentType: req.headers['content-type'],
        contentLength: length === undefined ? undefined : Number(length),
      },
      req,
    );
    return { stored: true };
  }
}
