import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { OrgApprovedGuard } from '../../common/guards/org-approved.guard';
import { PermissionGuard } from '../../common/guards/permission.guard';
import { OrgFormsController } from './org-forms.controller';
import { AdminFormsController } from './admin-forms.controller';
import { PublicFormsController } from './public-forms.controller';
import { OrgFormEmbedController } from './org-form-embed.controller';
import { AdminFormEmbedController } from './admin-form-embed.controller';
import { FormEmbedService } from './form-embed.service';
import { FormUsageService } from './form-usage.service';
import { FormsService } from './forms.service';

@Module({
  imports: [AuthModule],
  controllers: [
    OrgFormsController,
    AdminFormsController,
    PublicFormsController,
    OrgFormEmbedController,
    AdminFormEmbedController,
  ],
  providers: [
    FormsService,
    FormEmbedService,
    FormUsageService,
    OrgApprovedGuard,
    PermissionGuard,
  ],
})
export class FormsModule {}