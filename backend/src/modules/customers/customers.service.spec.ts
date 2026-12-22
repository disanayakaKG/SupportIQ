import { ConflictException, NotFoundException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';

import { PrismaService } from '../../database/prisma.service';
import { CustomersService } from './customers.service';

describe('CustomersService', () => {
  let service: CustomersService;
  let prismaService: {
    customer: {
      create: jest.Mock;
      findMany: jest.Mock;
      count: jest.Mock;
      findFirst: jest.Mock;
    };
    $transaction: jest.Mock;
  };

  const orgId = '11111111-1111-4111-8111-111111111111';
  const customerId = '22222222-2222-4222-8222-222222222222';
  const now = new Date();

  const sampleCustomer = {
    id: customerId,
    organizationId: orgId,
    name: 'John Smith',
    email: 'john@example.com',
    phone: '+94771234567',
    createdAt: now,
    updatedAt: now,
  };

  beforeEach(async () => {
    prismaService = {
      customer: {
        create: jest.fn(),
        findMany: jest.fn(),
        count: jest.fn(),
        findFirst: jest.fn(),
      },
      $transaction: jest.fn(),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        CustomersService,
        { provide: PrismaService, useValue: prismaService },
      ],
    }).compile();

    service = module.get<CustomersService>(CustomersService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('create', () => {
    it('creates a customer using authenticated organizationId and normalizes email/name', async () => {
      prismaService.customer.create.mockResolvedValue(sampleCustomer);

      const result = await service.create(orgId, {
        name: '  John Smith  ',
        email: '  JOHN@Example.COM ',
        phone: ' +94771234567 ',
      });

      expect(prismaService.customer.create).toHaveBeenCalledWith({
        data: {
          organizationId: orgId,
          name: 'John Smith',
          email: 'john@example.com',
          phone: '+94771234567',
        },
        select: {
          id: true,
          organizationId: true,
          name: true,
          email: true,
          phone: true,
          createdAt: true,
          updatedAt: true,
        },
      });
      expect(result).toEqual(sampleCustomer);
    });

    it('throws ConflictException (409) when email already exists in organization (P2002)', async () => {
      prismaService.customer.create.mockRejectedValue({ code: 'P2002' });

      await expect(
        service.create(orgId, {
          name: 'John Smith',
          email: 'john@example.com',
        }),
      ).rejects.toThrow(ConflictException);
    });
  });

  describe('findAll', () => {
    it('scopes query to organizationId, applies search/sort/pagination, and returns metadata', async () => {
      prismaService.customer.findMany.mockResolvedValue([sampleCustomer]);
      prismaService.customer.count.mockResolvedValue(23);

      const result = await service.findAll(orgId, {
        page: 2,
        limit: 10,
        search: 'john',
        sortBy: 'name',
        sortOrder: 'asc',
      });

      const expectedWhere = {
        organizationId: orgId,
        OR: [
          { name: { contains: 'john', mode: 'insensitive' } },
          { email: { contains: 'john', mode: 'insensitive' } },
        ],
      };

      expect(prismaService.customer.findMany).toHaveBeenCalledWith({
        where: expectedWhere,
        orderBy: { name: 'asc' },
        skip: 10,
        take: 10,
        select: {
          id: true,
          organizationId: true,
          name: true,
          email: true,
          phone: true,
          createdAt: true,
          updatedAt: true,
        },
      });
      expect(prismaService.customer.count).toHaveBeenCalledWith({
        where: expectedWhere,
      });
      expect(result).toEqual({
        data: [sampleCustomer],
        meta: {
          totalCount: 23,
          currentPage: 2,
          limit: 10,
          totalPages: 3,
        },
      });
    });

    it('returns totalPages: 0 when no customers exist', async () => {
      prismaService.customer.findMany.mockResolvedValue([]);
      prismaService.customer.count.mockResolvedValue(0);

      const result = await service.findAll(orgId, {});

      expect(result.meta).toEqual({
        totalCount: 0,
        currentPage: 1,
        limit: 10,
        totalPages: 0,
      });
    });
  });

  describe('findOne', () => {
    it('returns customer scoped by id and organizationId', async () => {
      prismaService.customer.findFirst.mockResolvedValue(sampleCustomer);

      const result = await service.findOne(orgId, customerId);

      expect(prismaService.customer.findFirst).toHaveBeenCalledWith({
        where: { id: customerId, organizationId: orgId },
        select: {
          id: true,
          organizationId: true,
          name: true,
          email: true,
          phone: true,
          createdAt: true,
          updatedAt: true,
        },
      });
      expect(result).toEqual(sampleCustomer);
    });

    it('throws NotFoundException (404) when customer does not exist or belongs to another org', async () => {
      prismaService.customer.findFirst.mockResolvedValue(null);

      await expect(service.findOne(orgId, customerId)).rejects.toThrow(
        NotFoundException,
      );
    });

    it('throws NotFoundException (404) on P2023 invalid UUID', async () => {
      prismaService.customer.findFirst.mockRejectedValue({ code: 'P2023' });

      await expect(service.findOne(orgId, 'bad-id')).rejects.toThrow(
        NotFoundException,
      );
    });
  });

  describe('update', () => {
    it('updates mutable fields scoped to organizationId without allowing organizationId changes', async () => {
      const updatedCustomer = {
        ...sampleCustomer,
        name: 'Jane Smith',
        email: 'jane@example.com',
        phone: null,
      };
      const updateManyMock = jest.fn().mockResolvedValue({ count: 1 });
      const findFirstMock = jest
        .fn()
        .mockResolvedValueOnce(sampleCustomer)
        .mockResolvedValueOnce(updatedCustomer);

      prismaService.$transaction.mockImplementation(
        async (callback: (tx: any) => Promise<any>) => {
          return callback({
            customer: {
              findFirst: findFirstMock,
              updateMany: updateManyMock,
            },
          });
        },
      );

      const result = await service.update(orgId, customerId, {
        name: '  Jane Smith ',
        email: ' JANE@Example.com ',
        phone: null,
      });

      expect(updateManyMock).toHaveBeenCalledWith({
        where: { id: customerId, organizationId: orgId },
        data: {
          name: 'Jane Smith',
          email: 'jane@example.com',
          phone: null,
        },
      });
      expect(result).toEqual(updatedCustomer);
    });

    it('throws NotFoundException (404) when updating another organization customer', async () => {
      prismaService.$transaction.mockImplementation(
        async (callback: (tx: any) => Promise<any>) => {
          return callback({
            customer: {
              findFirst: jest.fn().mockResolvedValue(null),
              updateMany: jest.fn(),
            },
          });
        },
      );

      await expect(
        service.update('other-org', customerId, { name: 'Hacker' }),
      ).rejects.toThrow(NotFoundException);
    });

    it('throws ConflictException (409) when updating to duplicate email in organization', async () => {
      prismaService.$transaction.mockImplementation(
        async (callback: (tx: any) => Promise<any>) => {
          return callback({
            customer: {
              findFirst: jest.fn().mockResolvedValue(sampleCustomer),
              updateMany: jest.fn().mockRejectedValue({ code: 'P2002' }),
            },
          });
        },
      );

      await expect(
        service.update(orgId, customerId, { email: 'existing@example.com' }),
      ).rejects.toThrow(ConflictException);
    });
  });

  describe('remove', () => {
    it('deletes a customer with no associated tickets', async () => {
      const deleteManyMock = jest.fn().mockResolvedValue({ count: 1 });
      const ticketCountMock = jest.fn().mockResolvedValue(0);

      prismaService.$transaction.mockImplementation(
        async (callback: (tx: any) => Promise<any>) => {
          return callback({
            customer: {
              findFirst: jest.fn().mockResolvedValue({ id: customerId }),
              deleteMany: deleteManyMock,
            },
            ticket: {
              count: ticketCountMock,
            },
          });
        },
      );

      const result = await service.remove(orgId, customerId);

      expect(ticketCountMock).toHaveBeenCalledWith({
        where: { customerId, organizationId: orgId },
      });
      expect(deleteManyMock).toHaveBeenCalledWith({
        where: { id: customerId, organizationId: orgId },
      });
      expect(result).toEqual({
        message: 'Customer deleted successfully',
        id: customerId,
      });
    });

    it('throws ConflictException (409) when customer has associated tickets', async () => {
      const deleteManyMock = jest.fn();

      prismaService.$transaction.mockImplementation(
        async (callback: (tx: any) => Promise<any>) => {
          return callback({
            customer: {
              findFirst: jest.fn().mockResolvedValue({ id: customerId }),
              deleteMany: deleteManyMock,
            },
            ticket: {
              count: jest.fn().mockResolvedValue(2),
            },
          });
        },
      );

      await expect(service.remove(orgId, customerId)).rejects.toThrow(
        ConflictException,
      );
      expect(deleteManyMock).not.toHaveBeenCalled();
    });

    it('throws ConflictException (409) on P2003 foreign-key violation', async () => {
      prismaService.$transaction.mockImplementation(
        async (callback: (tx: any) => Promise<any>) => {
          return callback({
            customer: {
              findFirst: jest.fn().mockResolvedValue({ id: customerId }),
              deleteMany: jest.fn().mockRejectedValue({ code: 'P2003' }),
            },
            ticket: {
              count: jest.fn().mockResolvedValue(0),
            },
          });
        },
      );

      await expect(service.remove(orgId, customerId)).rejects.toThrow(
        ConflictException,
      );
    });

    it('throws NotFoundException (404) when deleting customer from another organization', async () => {
      prismaService.$transaction.mockImplementation(
        async (callback: (tx: any) => Promise<any>) => {
          return callback({
            customer: {
              findFirst: jest.fn().mockResolvedValue(null),
              deleteMany: jest.fn(),
            },
            ticket: {
              count: jest.fn(),
            },
          });
        },
      );

      await expect(service.remove('other-org', customerId)).rejects.toThrow(
        NotFoundException,
      );
    });
  });
});
