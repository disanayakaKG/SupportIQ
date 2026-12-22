import type { TicketPriority, TicketStatus } from '../../generated/prisma/enums';
import type { SafeMessage } from './ticket-messages.service';

export const TICKET_SOCKET_EVENTS = {
  messageNew: 'ticket:message:new',
  statusUpdated: 'ticket:status:updated',
  assignmentUpdated: 'ticket:assignment:updated',
  priorityUpdated: 'ticket:priority:updated',
} as const;

export interface TicketStatusUpdatedEvent {
  ticketId: string;
  previousStatus: TicketStatus;
  newStatus: TicketStatus;
  updatedAt: Date;
  updatedBy: { id: string; email?: string };
}

export interface TicketPriorityUpdatedEvent {
  ticketId: string;
  previousPriority: TicketPriority;
  newPriority: TicketPriority;
  updatedAt: Date;
}

export interface SafeTicketAssignee {
  id: string;
  firstName: string;
  lastName: string;
  email: string;
}

export interface TicketAssignmentSnapshot {
  assignedToUserId: string | null;
  assignedTo: SafeTicketAssignee | null;
}

export interface TicketAssignmentUpdatedEvent {
  ticketId: string;
  previousAssignment: TicketAssignmentSnapshot;
  newAssignment: TicketAssignmentSnapshot;
  updatedAt: Date;
}

export type TicketMessageNewEvent = SafeMessage;
