import {
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Param,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { OrgApprovedGuard } from '../../common/guards/org-approved.guard';
import { PermissionGuard } from '../../common/guards/permission.guard';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { FORM_EMBED_ACTION } from '../../common/utils/permissions.util';
import type { JwtPayload } from '../../common/types/jwt-payload.interface';
import { AddEmbedDomainDto, UpdateEmbedDomainDto } from './dto/form-embed.dto';
import { FormEmbedService } from './form-embed.service';

const ENFORCE = { enforceForOrgAdmin: true } as const;

// For FormEmbedService a null owner means the Super Admin's forms, so a caller
// without an organisation must never get that far (PermissionGuard also
// refuses them).
export function orgOf(user: JwtPayload): string {
  if (!user.orgId) {
    throw new ForbiddenException('Organisation access required');
  }
  return user.orgId;
}

// The outside website an org's form may be embedded on. Same guards and the same
// JWT-only orgId as OrgFormsController. Setting it up — and so getting the
// form's embed code — needs Lead Forms > Embed code (FORM_EMBED_ACTION).
@UseGuards(JwtAuthGuard, OrgApprovedGuard, PermissionGuard)
@Controller('org/forms/:id/embed-domains')
export class OrgFormEmbedController {
  constructor(private readonly service: FormEmbedService) {}

  @RequirePermission('forms', 'view', ENFORCE)
  @Get()
  list(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return this.service.list(orgOf(user), id);
  }

  @RequirePermission('forms', FORM_EMBED_ACTION, ENFORCE)
  @Post()
  add(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: AddEmbedDomainDto,
  ) {
    return this.service.add(orgOf(user), id, dto.domain, {
      useVerified: dto.useVerified === true,
      projectName: dto.projectName,
    });
  }

  @RequirePermission('forms', FORM_EMBED_ACTION, ENFORCE)
  @Get(':domainId/file')
  file(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Param('domainId') domainId: string,
  ) {
    return this.service.file(orgOf(user), id, domainId);
  }

  @RequirePermission('forms', FORM_EMBED_ACTION, ENFORCE)
  @Post(':domainId/verify')
  verify(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Param('domainId') domainId: string,
  ) {
    return this.service.verify(orgOf(user), id, domainId);
  }

  // Changes the form's setup and deletes no form: Embed code, like add.
  @RequirePermission('forms', FORM_EMBED_ACTION, ENFORCE)
  @Delete(':domainId')
  remove(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Param('domainId') domainId: string,
  ) {
    return this.service.remove(orgOf(user), id, domainId);
  }

  @RequirePermission('forms', FORM_EMBED_ACTION, ENFORCE)
  @Patch(':domainId')
  updateProjectName(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Param('domainId') domainId: string,
    @Body() dto: UpdateEmbedDomainDto,
  ) {
    return this.service.update(orgOf(user), id, domainId, dto);
  }
}
