import {
  Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Query, Req, UseGuards,
} from '@nestjs/common';
import { Roles } from '../../common/decorators/roles.decorator';
import { RolesGuard } from '../../common/guards/roles.guard';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import type { AuthenticatedRequest } from '../auth/interfaces/authenticated-request.interface';
import { AcceptInvitationDto } from './dto/accept-invitation.dto';
import { InviteAgentDto } from './dto/invite-agent.dto';
import { QueryAgentsDto } from './dto/query-agents.dto';
import { UpdateAgentRoleDto } from './dto/update-agent-role.dto';
import { UpdateAgentStatusDto } from './dto/update-agent-status.dto';
import { AgentsService } from './agents.service';

@Controller('agents')
export class AgentsController {
  constructor(private readonly agentsService: AgentsService) {}

  @Get()
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('OWNER', 'ADMIN')
  findAll(@Req() req: AuthenticatedRequest, @Query() query: QueryAgentsDto) {
    return this.agentsService.findAll(req.user.organizationId, query);
  }

  @Post('invitations')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('OWNER', 'ADMIN')
  invite(@Req() req: AuthenticatedRequest, @Body() dto: InviteAgentDto) {
    return this.agentsService.invite(req.user.organizationId, req.user, dto);
  }

  @Post('invitations/accept')
  acceptInvitation(@Body() dto: AcceptInvitationDto) {
    return this.agentsService.acceptInvitation(dto);
  }

  @Delete('invitations/:invitationId')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('OWNER', 'ADMIN')
  revokeInvitation(@Req() req: AuthenticatedRequest, @Param('invitationId', ParseUUIDPipe) invitationId: string) {
    return this.agentsService.revokeInvitation(req.user.organizationId, req.user, invitationId);
  }

  @Get(':userId/workload')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('OWNER', 'ADMIN')
  workload(@Req() req: AuthenticatedRequest, @Param('userId', ParseUUIDPipe) userId: string) {
    return this.agentsService.getWorkload(req.user.organizationId, userId);
  }

  @Get(':userId/performance')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('OWNER', 'ADMIN')
  performance(@Req() req: AuthenticatedRequest, @Param('userId', ParseUUIDPipe) userId: string) {
    return this.agentsService.getPerformance(req.user.organizationId, userId);
  }

  @Get(':userId')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('OWNER', 'ADMIN')
  findOne(@Req() req: AuthenticatedRequest, @Param('userId', ParseUUIDPipe) userId: string) {
    return this.agentsService.findOne(req.user.organizationId, userId);
  }

  @Patch(':userId/role')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('OWNER', 'ADMIN')
  updateRole(@Req() req: AuthenticatedRequest, @Param('userId', ParseUUIDPipe) userId: string, @Body() dto: UpdateAgentRoleDto) {
    return this.agentsService.updateRole(req.user.organizationId, req.user, userId, dto);
  }

  @Patch(':userId/status')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('OWNER', 'ADMIN')
  updateStatus(@Req() req: AuthenticatedRequest, @Param('userId', ParseUUIDPipe) userId: string, @Body() dto: UpdateAgentStatusDto) {
    return this.agentsService.updateStatus(req.user.organizationId, req.user, userId, dto);
  }

  @Delete(':userId')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('OWNER', 'ADMIN')
  remove(@Req() req: AuthenticatedRequest, @Param('userId', ParseUUIDPipe) userId: string) {
    return this.agentsService.remove(req.user.organizationId, req.user, userId);
  }
}
