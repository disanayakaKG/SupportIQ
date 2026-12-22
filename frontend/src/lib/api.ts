import type { AcceptInvitationRequest, AcceptInvitationResponse, AgentDetails, AgentListResponse, AgentPerformance, AgentQuery, AgentWorkload, AssignTicketRequest, CreateSLAPolicyRequest, CreateTicketMessageRequest, CreateTicketRequest, Customer, InviteAgentRequest, InviteAgentResponse, KnowledgeAnswer, Notification, NotificationQuery, NotificationsListResponse, Session, SLAPolicy, SLAReport, Ticket, TicketListResponse, TicketMessagesResponse, TicketMessage, TicketQuery, TicketSLA, UnreadNotificationCount, UpdateAgentRoleRequest, UpdateAgentStatusRequest, UpdateSLAPolicyRequest, UpdateTicketPriorityRequest, UpdateTicketRequest, UpdateTicketStatusRequest } from '@/types';

export class ApiError extends Error {
  constructor(public readonly status: number, message: string) { super(message); this.name = 'ApiError'; }
}

let accessToken: string | null = null;
export function setAccessToken(token: string | null): void {
  accessToken = token;
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('supportiq:token-changed', { detail: token }));
}

const baseUrl = (process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3000/api').replace(/\/$/, '');
let refreshRequest: Promise<Session> | null = null;

async function request<T>(path: string, init: RequestInit = {}, retry = true): Promise<T> {
  const headers = new Headers(init.headers);
  if (accessToken) headers.set('Authorization', `Bearer ${accessToken}`);
  if (init.body && !(init.body instanceof FormData) && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
  const response = await fetch(`${baseUrl}${path}`, { ...init, headers, credentials: 'include' });
  if (response.status === 401 && retry && !path.startsWith('/auth/')) {
    try {
      refreshRequest ??= request<Session>('/auth/refresh', { method: 'POST' }, false).finally(() => { refreshRequest = null; });
      const session = await refreshRequest; setAccessToken(session.accessToken);
      const retryHeaders = new Headers(init.headers);
      if (accessToken) retryHeaders.set('Authorization', `Bearer ${accessToken}`);
      const retryResponse = await fetch(`${baseUrl}${path}`, { ...init, headers: retryHeaders, credentials: 'include' });
      const retryText = retryResponse.status === 204 ? '' : await retryResponse.text();
      let retryData: unknown;
      try { retryData = retryText ? JSON.parse(retryText) as unknown : undefined; } catch { retryData = retryText; }
      if (!retryResponse.ok) {
        const message = typeof retryData === 'object' && retryData !== null && 'message' in retryData ? String((retryData as { message: unknown }).message) : retryResponse.statusText || 'Request failed';
        throw new ApiError(retryResponse.status, message);
      }
      return retryData as T;
    } catch (error) {
      if (error instanceof ApiError && error.status !== 401) throw error;
      if (typeof window !== 'undefined') window.dispatchEvent(new Event('supportiq:unauthorized'));
      throw new ApiError(401, 'Unauthorized');
    }
  }
  const text = response.status === 204 ? '' : await response.text();
  let data: unknown;
  try { data = text ? JSON.parse(text) as unknown : undefined; } catch { data = text; }
  if (!response.ok) {
    const message = typeof data === 'object' && data !== null && 'message' in data ? String((data as { message: unknown }).message) : response.statusText || 'Request failed';
    throw new ApiError(response.status, message);
  }
  return data as T;
}
const json = (method: string, body?: unknown): RequestInit => ({ method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
const query = (value?: object | string): string => {
  if (!value) return '';
  const params = typeof value === 'string' ? new URLSearchParams(value) : new URLSearchParams(Object.entries(value).flatMap(([k, v]) => v === undefined || v === null ? [] : [[k, String(v)]]));
  const result = params.toString(); return result ? `?${result}` : '';
};

export const api = {
  login: (body: { email: string; password: string; organizationSlug: string }) => request<Session>('/auth/login', json('POST', body)),
  register: (body: Record<string, string>) => request<Session>('/auth/register', json('POST', body)),
  refresh: () => request<Session>('/auth/refresh', json('POST')),
  logout: () => request<{ message: string }>('/auth/logout', json('POST')),
  logoutAll: () => request<{ message: string }>('/auth/logout-all', json('POST')),
  me: () => request<{ id: string; email: string; organizationId: string; role: string }>('/auth/me'),
  sessions: () => request<Array<{ id: string; createdAt: string; lastUsedAt: string; expiresAt: string; userAgent: string | null; ipAddress: string | null; isCurrent: boolean; revoked: boolean; revokedAt: string | null }>>('/auth/sessions'),
  customers: (q?: string) => request<{ data: Customer[]; meta: { totalCount: number; currentPage: number; limit: number; totalPages: number } }>(`/customers${query(q)}`),
  customer: (id: string) => request<Customer>(`/customers/${encodeURIComponent(id)}`),
  createCustomer: (body: Pick<Customer, 'name' | 'email' | 'phone'>) => request<Customer>('/customers', json('POST', body)),
  updateCustomer: (id: string, body: Partial<Pick<Customer, 'name' | 'email' | 'phone'>>) => request<Customer>(`/customers/${encodeURIComponent(id)}`, json('PATCH', body)),
  deleteCustomer: (id: string) => request<void>(`/customers/${encodeURIComponent(id)}`, json('DELETE')),
  tickets: (q?: TicketQuery) => request<TicketListResponse>(`/tickets${query(q)}`),
  ticket: (id: string) => request<Ticket>(`/tickets/${encodeURIComponent(id)}`),
  createTicket: (body: CreateTicketRequest) => request<Ticket>('/tickets', json('POST', body)),
  updateTicket: (id: string, body: UpdateTicketRequest) => request<Ticket>(`/tickets/${encodeURIComponent(id)}`, json('PATCH', body)),
  deleteTicket: (id: string) => request<{ id: string; message: string }>(`/tickets/${encodeURIComponent(id)}`, json('DELETE')),
  assignTicket: (id: string, body: AssignTicketRequest) => request<Ticket>(`/tickets/${encodeURIComponent(id)}/assignment`, json('PATCH', body)),
  updateTicketStatus: (id: string, body: UpdateTicketStatusRequest) => request<Ticket>(`/tickets/${encodeURIComponent(id)}/status`, json('PATCH', body)),
  updateTicketPriority: (id: string, body: UpdateTicketPriorityRequest) => request<Ticket>(`/tickets/${encodeURIComponent(id)}/priority`, json('PATCH', body)),
  ticketMessages: (id: string, page = 1, limit = 50) => request<TicketMessagesResponse>(`/tickets/${encodeURIComponent(id)}/messages?page=${page}&limit=${limit}`),
  sendTicketMessage: (id: string, body: CreateTicketMessageRequest) => request<TicketMessage>(`/tickets/${encodeURIComponent(id)}/messages`, json('POST', body)),
  agents: (q?: AgentQuery) => request<AgentListResponse>(`/agents${query(q)}`),
  agent: (id: string) => request<AgentDetails>(`/agents/${encodeURIComponent(id)}`),
  agentWorkload: (id: string) => request<AgentWorkload>(`/agents/${encodeURIComponent(id)}/workload`),
  agentPerformance: (id: string) => request<AgentPerformance>(`/agents/${encodeURIComponent(id)}/performance`),
  inviteAgent: (body: InviteAgentRequest) => request<InviteAgentResponse>('/agents/invitations', json('POST', body)),
  acceptInvitation: (body: AcceptInvitationRequest) => request<AcceptInvitationResponse>('/agents/invitations/accept', json('POST', body)),
  revokeInvitation: (id: string) => request<{ id: string; message: string }>(`/agents/invitations/${encodeURIComponent(id)}`, json('DELETE')),
  updateAgentRole: (id: string, body: UpdateAgentRoleRequest) => request<AgentDetails>(`/agents/${encodeURIComponent(id)}/role`, json('PATCH', body)),
  updateAgentStatus: (id: string, body: UpdateAgentStatusRequest) => request<AgentDetails>(`/agents/${encodeURIComponent(id)}/status`, json('PATCH', body)),
  removeAgent: (id: string) => request<{ message: string; userId: string; email: string; unassignedTicketCount: number }>(`/agents/${encodeURIComponent(id)}`, json('DELETE')),
  notifications: (q?: NotificationQuery) => request<NotificationsListResponse>(`/notifications${query(q)}`),
  unreadNotificationCount: () => request<UnreadNotificationCount>('/notifications/unread-count'),
  markNotificationRead: (id: string) => request<Notification>(`/notifications/${encodeURIComponent(id)}/read`, json('PATCH')),
  markAllNotificationsRead: () => request<{ count: number }>('/notifications/read-all', json('PATCH')),
  deleteNotification: (id: string) => request<void>(`/notifications/${encodeURIComponent(id)}`, json('DELETE')),
  slaPolicies: () => request<SLAPolicy[]>('/sla/policies'),
  createSlaPolicy: (body: CreateSLAPolicyRequest) => request<SLAPolicy>('/sla/policies', json('POST', body)),
  updateSlaPolicy: (id: string, body: UpdateSLAPolicyRequest) => request<SLAPolicy>(`/sla/policies/${encodeURIComponent(id)}`, json('PATCH', body)),
  deactivateSlaPolicy: (id: string) => request<SLAPolicy>(`/sla/policies/${encodeURIComponent(id)}/deactivate`, json('PATCH')),
  ticketSla: (id: string) => request<TicketSLA>(`/sla/tickets/${encodeURIComponent(id)}`),
  slaReport: () => request<SLAReport>('/sla/report'),
  answerKnowledgeQuestion: (body: { question: string; topK?: number }) => request<KnowledgeAnswer>('/knowledge-base/answer', json('POST', body)),
};
