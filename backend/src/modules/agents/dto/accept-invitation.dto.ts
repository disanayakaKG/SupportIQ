import { IsOptional, IsString, Matches, MaxLength, MinLength } from 'class-validator';

export class AcceptInvitationDto {
  @IsString()
  @Matches(/^[a-f0-9]{64}$/i)
  token!: string;

  @IsOptional()
  @IsString() @MinLength(8) @MaxLength(72)
  password?: string;
}
