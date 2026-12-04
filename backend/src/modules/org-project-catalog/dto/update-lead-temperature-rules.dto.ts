import { IsInt, IsOptional, Max, Min, ValidateIf } from 'class-validator';

// "From this many Audit updates" per temperature; null (or omitted) turns
// that temperature off.
export class UpdateLeadTemperatureRulesDto {
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsInt()
  @Min(1)
  @Max(1000)
  hotFrom?: number | null;

  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsInt()
  @Min(1)
  @Max(1000)
  warmFrom?: number | null;

  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsInt()
  @Min(1)
  @Max(1000)
  coldFrom?: number | null;
}
