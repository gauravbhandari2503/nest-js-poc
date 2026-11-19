import { IsUUID } from 'class-validator';
import { PaginationQueryDto } from '../../../common/dto/pagination-query.dto.js';

export class PublicTheaterDto {
  id: string;
  name: string;
  address: string;
  pincode: string;
  cityId: string;
  /** The company that runs the theater. */
  company: { id: string; name: string };
}

export class ListPublicTheatersQueryDto extends PaginationQueryDto {
  @IsUUID()
  cityId: string;
}
