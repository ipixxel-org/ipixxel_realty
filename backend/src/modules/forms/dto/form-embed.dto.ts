import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

export class AddEmbedDomainDto {
  @IsString()
  @MaxLength(300)
  domain!: string;

  /**
   * Required project name shown in Lead Center for external page leads
   * ("Project Name (External)"). Editable later by the form owner.
   */
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Enter the project name before adding the website.' })
  @MaxLength(200)
  projectName!: string;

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
   * Project name shown in Lead Center for external page leads
   * ("Project Name (External)"). It can be changed, but not cleared.
   */
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'The project name is required.' })
  @MaxLength(200)
  projectName!: string;
}
