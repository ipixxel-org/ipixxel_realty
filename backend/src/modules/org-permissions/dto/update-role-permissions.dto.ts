import {
  ArrayNotEmpty,
  IsArray,
  IsBoolean,
  IsIn,
  IsOptional,
  IsNotEmpty,
  IsString,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import {
  PERMISSION_ACTIONS,
  PERMISSION_MODULE_KEYS,
} from '../../../common/utils/permissions.util';

export class RolePermissionItemDto {
  @IsIn(PERMISSION_MODULE_KEYS)
  moduleKey: string;

  @IsBoolean()
  canView: boolean;

  @IsBoolean()
  canAdd: boolean;

  @IsBoolean()
  canEdit: boolean;

  @IsBoolean()
  canDelete: boolean;

  @IsBoolean()
  canApprove: boolean;

  // Users module only; optional so older clients keep working.
  @IsOptional()
  @IsBoolean()
  canActivate?: boolean;

  @IsOptional()
  @IsBoolean()
  canDeactivate?: boolean;

  // Projects module only (Add lead).
  @IsOptional()
  @IsBoolean()
  canAddLead?: boolean;

  // Lead Center only (Assign / Status).
  @IsOptional()
  @IsBoolean()
  canAssign?: boolean;

  @IsOptional()
  @IsBoolean()
  canStatus?: boolean;

  // Lead Forms only (Embed code).
  @IsOptional()
  @IsBoolean()
  canEmbed?: boolean;
}

/** Full-set replace of one role's permissions within the org. */
export class UpdateRolePermissionsDto {
  @IsArray()
  @ArrayNotEmpty()
  @ValidateNested({ each: true })
  @Type(() => RolePermissionItemDto)
  permissions: RolePermissionItemDto[];
}
