import { Type } from 'class-transformer';
import { IsInt, IsString, Matches, MaxLength, Min } from 'class-validator';

/** The signed address a picture upload goes to (made by the movie image endpoints). */
export class LocalUploadQueryDto {
  @IsString()
  @MaxLength(400)
  key: string;

  @IsString()
  @MaxLength(100)
  type: string;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  size: number;

  @Type(() => Number)
  @IsInt()
  exp: number;

  @IsString()
  @Matches(/^[0-9a-f]{64}$/)
  sig: string;
}
