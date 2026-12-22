import { NotFoundException } from '@nestjs/common';
import { NotificationsService } from './notifications.service';

describe('NotificationsService', () => {
  const prisma = { notification: { findMany: jest.fn(), count: jest.fn(), findFirst: jest.fn(), update: jest.fn(), updateMany: jest.fn(), deleteMany: jest.fn() } } as any;
  const gateway = { emitNotification: jest.fn() } as any;
  const service = new NotificationsService(prisma, gateway);
  beforeEach(() => jest.clearAllMocks());

  it('scopes list and unread count to recipient and organization', async () => {
    prisma.notification.findMany.mockResolvedValue([]); prisma.notification.count.mockResolvedValue(4);
    await service.findAll('user-1', 'org-1', { page: 2, limit: 10 });
    expect(prisma.notification.findMany.mock.calls[0][0].where).toEqual({ recipientUserId: 'user-1', organizationId: 'org-1' });
    expect(await service.unreadCount('user-1', 'org-1')).toEqual({ unreadCount: 4 });
  });

  it('hides notifications outside the authenticated scope', async () => {
    prisma.notification.findFirst.mockResolvedValue(null);
    await expect(service.markRead('user-1', 'org-1', 'notification-1')).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.notification.findFirst.mock.calls[0][0].where).toEqual({ id: 'notification-1', recipientUserId: 'user-1', organizationId: 'org-1' });
  });

  it('deletes only notifications owned by the authenticated user', async () => {
    prisma.notification.deleteMany.mockResolvedValue({ count: 1 });
    await service.remove('user-1', 'org-1', 'notification-1');
    expect(prisma.notification.deleteMany.mock.calls[0][0].where).toEqual({ id: 'notification-1', recipientUserId: 'user-1', organizationId: 'org-1' });
  });
});
