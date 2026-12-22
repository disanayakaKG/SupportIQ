import {
  Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Query, Req, UseGuards,
} from '@nestjs/common';
import { Roles } from '../../common/decorators/roles.decorator';
import { RolesGuard } from '../../common/guards/roles.guard';
import type { AuthenticatedRequest } from '../auth/interfaces/authenticated-request.interface';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { AssignTicketDto } from './dto/assign-ticket.dto';
import { CreateMessageDto } from './dto/create-message.dto';
import { CreateTicketDto } from './dto/create-ticket.dto';
import { QueryMessagesDto } from './dto/query-messages.dto';
import { QueryTicketsDto } from './dto/query-tickets.dto';
import { UpdateTicketPriorityDto } from './dto/update-ticket-priority.dto';
import { UpdateTicketStatusDto } from './dto/update-ticket-status.dto';
import { UpdateTicketDto } from './dto/update-ticket.dto';
import { TicketsService } from './tickets.service';
import { TicketMessagesService } from './ticket-messages.service';

@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('tickets')
export class TicketsController {
  constructor(
    private readonly ticketsService: TicketsService,
    private readonly ticketMessagesService: TicketMessagesService,
  ) {}

  @Post()
  create(@Req() req: AuthenticatedRequest, @Body() dto: CreateTicketDto) {
    return this.ticketsService.create(req.user.organizationId, dto, req.user);
  }

  @Get()
  findAll(@Req() req: AuthenticatedRequest, @Query() query: QueryTicketsDto) {
    return this.ticketsService.findAll(req.user.organizationId, query);
  }

  @Get(':id')
  findOne(@Req() req: AuthenticatedRequest, @Param('id', ParseUUIDPipe) id: string) {
    return this.ticketsService.findOne(req.user.organizationId, id);
  }

  @Patch(':id')
  update(@Req() req: AuthenticatedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateTicketDto) {
    return this.ticketsService.update(req.user.organizationId, id, dto, req.user);
  }

  @Delete(':id')
  remove(@Req() req: AuthenticatedRequest, @Param('id', ParseUUIDPipe) id: string) {
    return this.ticketsService.remove(req.user.organizationId, id, req.user);
  }

  @Patch(':id/assignment')
  @Roles('OWNER', 'ADMIN')
  assign(@Req() req: AuthenticatedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() dto: AssignTicketDto) {
    return this.ticketsService.assignTicket(req.user.organizationId, id, dto.assignedToUserId, req.user);
  }

  @Patch(':id/status')
  updateStatus(@Req() req: AuthenticatedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateTicketStatusDto) {
    return this.ticketsService.updateStatus(req.user.organizationId, id, dto, req.user);
  }

  @Patch(':id/priority')
  updatePriority(@Req() req: AuthenticatedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateTicketPriorityDto) {
    return this.ticketsService.updatePriority(req.user.organizationId, id, dto, req.user);
  }

  @Get(':id/messages')
  findMessages(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: QueryMessagesDto,
  ) {
    return this.ticketMessagesService.findMessages(id, req.user.organizationId, query, req.user);
  }

  @Post(':id/messages')
  createAgentMessage(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CreateMessageDto,
  ) {
    return this.ticketMessagesService.createAgentMessage(id, req.user.organizationId, dto, req.user);
  }
}
