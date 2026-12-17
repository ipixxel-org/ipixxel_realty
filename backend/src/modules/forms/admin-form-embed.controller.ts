import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { SuperAdminGuard } from '../../common/guards/super-admin.guard';
import { AddEmbedDomainDto, UpdateEmbedDomainDto } from './dto/form-embed.dto';
import { FormEmbedService } from './form-embed.service';

// Same as OrgFormEmbedController, for the Super Admin's own forms (orgId null).
// SuperAdminGuard maps /admin/forms to the admin_forms permission.
@UseGuards(JwtAuthGuard, SuperAdminGuard)
@Controller('admin/forms/:id/embed-domains')
export class AdminFormEmbedController {
  constructor(private readonly service: FormEmbedService) {}

  @Get()
  list(@Param('id') id: string) {
    return this.service.list(null, id);
  }

  @Post()
  add(@Param('id') id: string, @Body() dto: AddEmbedDomainDto) {
    return this.service.add(null, id, dto.domain, {
      useVerified: dto.useVerified === true,
      projectName: dto.projectName,
    });
  }

  @Get(':domainId/file')
  file(@Param('id') id: string, @Param('domainId') domainId: string) {
    return this.service.file(null, id, domainId);
  }

  @Post(':domainId/verify')
  verify(@Param('id') id: string, @Param('domainId') domainId: string) {
    return this.service.verify(null, id, domainId);
  }

  @Delete(':domainId')
  remove(@Param('id') id: string, @Param('domainId') domainId: string) {
    return this.service.remove(null, id, domainId);
  }

  @Patch(':domainId')
  updateProjectName(@Param('id') id: string, @Param('domainId') domainId: string, @Body() dto: UpdateEmbedDomainDto) {
    return this.service.update(null, id, domainId, dto);
  }
}
