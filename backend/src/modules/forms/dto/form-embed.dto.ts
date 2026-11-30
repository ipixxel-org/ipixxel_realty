import { IsBoolean, IsOptional, IsString, MaxLength } from 'class-validator';

export class AddEmbedDomainDto {
  @IsString()
  @MaxLength(300)
  domain!: string;
}

export class EmbedSessionDto {
  /** True when the form is shown inside an iframe. */
  @IsBoolean()
  framed!: boolean;

  /** Origin of the page around the iframe, e.g. "https://abc.com". */
  @IsOptional()
  @IsString()
  @MaxLength(300)
  parentOrigin?: string;
}
