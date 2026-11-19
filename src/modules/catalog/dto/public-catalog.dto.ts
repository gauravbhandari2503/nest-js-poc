import { PaginationQueryDto } from '../../../common/dto/pagination-query.dto.js';

/** A city a customer can pick: it has at least one theater they can book at. */
export class PublicCityDto {
  id: string;
  name: string;
  state: string;
}

export class ListPublicCitiesQueryDto extends PaginationQueryDto {}
