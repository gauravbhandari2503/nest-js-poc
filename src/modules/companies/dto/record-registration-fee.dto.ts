import { Transform } from 'class-transformer';
import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';

/** How the fee was paid. Only cash for now; online payment joins when the gateway does. */
export const REGISTRATION_FEE_METHODS = ['CASH'] as const;
export type RegistrationFeeMethod = (typeof REGISTRATION_FEE_METHODS)[number];

export class RecordRegistrationFeeDto {
  @IsOptional()
  @IsIn(REGISTRATION_FEE_METHODS)
  method: RegistrationFeeMethod = 'CASH';

  /** A receipt number or note for the books. */
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @MaxLength(100)
  reference?: string;
}
