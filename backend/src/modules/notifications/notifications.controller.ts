import { Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Query, Req, UseGuards } from '@nestjs/common';
import type { AuthenticatedRequest } from '../auth/interfaces/authenticated-request.interface';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { QueryNotificationsDto } from './dto/query-notifications.dto';
import { NotificationsService } from './notifications.service';

@UseGuards(JwtAuthGuard)
@Controller('notifications')
export class NotificationsController {
  constructor(private readonly service: NotificationsService) {}
  @Get() findAll(@Req() req: AuthenticatedRequest, @Query() query: QueryNotificationsDto) { return this.service.findAll(req.user.id, req.user.organizationId, query); }
  @Get('unread-count') unread(@Req() req: AuthenticatedRequest) { return this.service.unreadCount(req.user.id, req.user.organizationId); }
  @Patch('read-all') readAll(@Req() req: AuthenticatedRequest) { return this.service.markAllRead(req.user.id, req.user.organizationId); }
  @Patch(':id/read') read(@Req() req: AuthenticatedRequest, @Param('id', ParseUUIDPipe) id: string) { return this.service.markRead(req.user.id, req.user.organizationId, id); }
  @Delete(':id') remove(@Req() req: AuthenticatedRequest, @Param('id', ParseUUIDPipe) id: string) { return this.service.remove(req.user.id, req.user.organizationId, id); }
}
