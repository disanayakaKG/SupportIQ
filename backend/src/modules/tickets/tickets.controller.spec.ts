import { Test, TestingModule } from '@nestjs/testing';
import type { AuthenticatedRequest } from '../auth/interfaces/authenticated-request.interface';
import { TicketsController } from './tickets.controller';
import { TicketMessagesService } from './ticket-messages.service';
import { TicketsService } from './tickets.service';

describe('TicketsController', () => {
  let controller: TicketsController;
  let service: Record<string, jest.Mock>;
  let messages: Record<string, jest.Mock>;
  const req = { user: { id: 'u-1', email: 'agent@example.com', organizationId: 'org-1', role: 'AGENT', sessionId: 's-1' } } as AuthenticatedRequest;

  beforeEach(async () => {
    service = Object.fromEntries(['create','findAll','findOne','update','remove','assignTicket','updateStatus','updatePriority'].map((name) => [name, jest.fn()]));
    messages = { findMessages: jest.fn(), createAgentMessage: jest.fn() };
    const module: TestingModule = await Test.createTestingModule({ controllers: [TicketsController], providers: [{ provide: TicketsService, useValue: service }, { provide: TicketMessagesService, useValue: messages }] }).compile();
    controller = module.get(TicketsController);
  });

  it('uses the authenticated organization for every request', async () => {
    const dto = { customerId: 'c-1', subject: 'Test issue', description: 'A sufficiently detailed issue.' } as any;
    await controller.create(req, dto);
    await controller.findAll(req, {});
    await controller.findOne(req, 'ticket-1');
    await controller.update(req, 'ticket-1', { subject: 'New subject' });
    await controller.remove(req, 'ticket-1');
    await controller.assign(req, 'ticket-1', { assignedToUserId: null });
    await controller.updateStatus(req, 'ticket-1', { status: 'OPEN' } as any);
    await controller.updatePriority(req, 'ticket-1', { priority: 'HIGH' } as any);
    expect(service.create).toHaveBeenCalledWith('org-1', dto, req.user);
    expect(service.findAll).toHaveBeenCalledWith('org-1', {});
    expect(service.findOne).toHaveBeenCalledWith('org-1', 'ticket-1');
    expect(service.update).toHaveBeenCalledWith('org-1', 'ticket-1', { subject: 'New subject' }, req.user);
    expect(service.remove).toHaveBeenCalledWith('org-1', 'ticket-1', req.user);
    expect(service.assignTicket).toHaveBeenCalledWith('org-1', 'ticket-1', null, req.user);
    expect(service.updateStatus).toHaveBeenCalledWith('org-1', 'ticket-1', { status: 'OPEN' }, req.user);
    expect(service.updatePriority).toHaveBeenCalledWith('org-1', 'ticket-1', { priority: 'HIGH' }, req.user);
  });

  it('uses the authenticated tenant and identity for conversation routes', async () => {
    const query = { page: 2, limit: 20 };
    const dto = { body: 'Hello customer' };
    await controller.findMessages(req, 'ticket-1', query);
    await controller.createAgentMessage(req, 'ticket-1', dto);
    expect(messages.findMessages).toHaveBeenCalledWith('ticket-1', 'org-1', query, req.user);
    expect(messages.createAgentMessage).toHaveBeenCalledWith('ticket-1', 'org-1', dto, req.user);
  });
});
