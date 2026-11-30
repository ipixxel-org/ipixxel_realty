import { Body, Controller, Get, Headers, Param, Post } from '@nestjs/common';
import { FormsService } from './forms.service';
import { FormEmbedService } from './form-embed.service';
import { EmbedSessionDto } from './dto/form-embed.dto';

// Public, unauthenticated access for forms shown to visitors.
@Controller('public/forms')
export class PublicFormsController {
  constructor(
    private readonly service: FormsService,
    private readonly embeds: FormEmbedService,
  ) {}

  // Popup links on our own landing pages only know the form's `embed.id`. The
  // lead goes to the landing page's org, so this only supplies the fields.
  @Get('embed/:embedId')
  getByEmbed(@Param('embedId') embedId: string) {
    return this.service.getPublicByEmbed(embedId);
  }

  // Read by the Next.js server for the embed page's frame-ancestors header.
  @Get('embed/:ref/policy')
  framePolicy(@Param('ref') ref: string) {
    return this.embeds.framePolicy(ref);
  }

  // The standalone embed page: checks where it's shown, and returns the form
  // with the token its lead must be submitted with.
  @Post('embed-session/:ref')
  openSession(
    @Param('ref') ref: string,
    @Body() dto: EmbedSessionDto,
    @Headers('origin') origin?: string,
  ) {
    return this.embeds.openSession(ref, dto, origin);
  }
}
