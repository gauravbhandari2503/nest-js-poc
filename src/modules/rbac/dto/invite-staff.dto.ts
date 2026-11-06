import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsEmail,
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

export const employeeIdTransform = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

export const EMPLOYEE_ID_MESSAGE =
  'employeeId may contain letters, digits and . _ - / and must start with a letter or digit';

export class InviteStaffDto {
  @Transform(({ value }) =>
    typeof value === 'string' ? value.trim().toLowerCase() : value,
  )
  @IsEmail()
  email: string;

  /** A role from `GET /v1/admin/staff/roles`. */
  @IsUUID()
  roleId: string;

  /** Theaters the person works at; empty or left out means none yet. */
  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @ArrayMaxSize(100)
  @IsUUID(undefined, { each: true })
  theaterIds?: string[];

  /** The company's own staff number. Left out: the person gets `bmt_<user id>`. */
  @IsOptional()
  @Transform(employeeIdTransform)
  @IsString()
  @MaxLength(EMPLOYEE_ID_MAX_LENGTH)
  @Matches(EMPLOYEE_ID_PATTERN, { message: EMPLOYEE_ID_MESSAGE })
  employeeId?: string;
}
