import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Req, UseGuards } from '@nestjs/common';
import { Roles } from '../../common/decorators/roles.decorator';
import { RolesGuard } from '../../common/guards/roles.guard';
import type { AuthenticatedRequest } from '../auth/interfaces/authenticated-request.interface';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CreateSlaPolicyDto, UpdateSlaPolicyDto } from './dto/sla-policy.dto';
import { SlaService } from './sla.service';

@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('sla')
export class SlaController {
  constructor(private readonly service: SlaService) {}
  @Get('policies') list(@Req() req: AuthenticatedRequest) { return this.service.listPolicies(req.user.organizationId); }
  @Post('policies') @Roles('OWNER', 'ADMIN') create(@Req() req: AuthenticatedRequest, @Body() dto: CreateSlaPolicyDto) { return this.service.createPolicy(req.user.organizationId, dto); }
  @Patch('policies/:id') @Roles('OWNER', 'ADMIN') update(@Req() req: AuthenticatedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateSlaPolicyDto) { return this.service.updatePolicy(req.user.organizationId, id, dto); }
  @Patch('policies/:id/deactivate') @Roles('OWNER', 'ADMIN') deactivate(@Req() req: AuthenticatedRequest, @Param('id', ParseUUIDPipe) id: string) { return this.service.deactivatePolicy(req.user.organizationId, id); }
  @Get('tickets/:id') getTicket(@Req() req: AuthenticatedRequest, @Param('id', ParseUUIDPipe) id: string) { return this.service.getTicketSla(req.user.organizationId, id); }
  @Get('report') report(@Req() req: AuthenticatedRequest) { return this.service.report(req.user.organizationId); }
}
