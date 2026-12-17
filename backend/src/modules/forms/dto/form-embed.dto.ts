import { IsBoolean, IsOptional, IsString, MaxLength } from 'class-validator';

export class AddEmbedDomainDto {
  @IsString()
  @MaxLength(300)
  domain!: string;

  /**
   * Optional project name shown in Lead Center for external page leads
   * ("Project Name (external page)"). Editable by the form owner.
   */
  @IsOptional()
  @IsString()
  @MaxLength(200)
  projectName?: string;

  /**
   * The website is already verified for another of the owner's forms: reuse
   * that verification instead of uploading a new file.
   */
  @IsOptional()
  @IsBoolean()
  useVerified?: boolean;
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

export class UpdateEmbedDomainDto {
  /**
   * Optional project name shown in Lead Center for external page leads
   * ("Project Name (external page)"). Editable by the form owner.
   */
  @IsOptional()
  @IsString()
  @MaxLength(200)
  projectName?: string;
}
