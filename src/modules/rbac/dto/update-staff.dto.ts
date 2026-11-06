import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
} from 'class-validator';
import {
  EMPLOYEE_ID_MAX_LENGTH,
  EMPLOYEE_ID_PATTERN,
} from '../domain/employee-id.js';
import {
  EMPLOYEE_ID_MESSAGE,
  employeeIdTransform,
} from './invite-staff.dto.js';

/** Every field is optional; at least one must be sent. */
export class UpdateStaffDto {
  @IsOptional()
  @IsUUID()
  roleId?: string;

  /** Replaces the whole list; `[]` removes every theater. */
  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @ArrayMaxSize(100)
  @IsUUID(undefined, { each: true })
  theaterIds?: string[];

  @IsOptional()
  @Transform(employeeIdTransform)
  @IsString()
  @MaxLength(EMPLOYEE_ID_MAX_LENGTH)
  @Matches(EMPLOYEE_ID_PATTERN, { message: EMPLOYEE_ID_MESSAGE })
  employeeId?: string;
}
