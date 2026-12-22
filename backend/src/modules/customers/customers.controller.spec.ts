import { INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Test, TestingModule } from '@nestjs/testing';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { App } from 'supertest/types';

import { PrismaModule } from '../../database/prisma.module';
import { PrismaService } from '../../database/prisma.service';
import { OrganizationRole, UserStatus } from '../../generated/prisma/enums';
import { AuthModule } from '../auth/auth.module';
import type { AuthenticatedRequest } from '../auth/interfaces/authenticated-request.interface';
import { CustomersController } from './customers.controller';
import { CustomersModule } from './customers.module';
import { CustomersService } from './customers.service';

const TEST_JWT_SECRET = 'customers-test-jwt-secret-key';

describe('CustomersController', () => {
  let controller: CustomersController;
  let customersService: {
    create: jest.Mock;
    findAll: jest.Mock;
    findOne: jest.Mock;
    update: jest.Mock;
    remove: jest.Mock;
  };

  const mockReq = {
    user: {
      id: 'user-1',
      email: 'agent@supportiq.test',
      organizationId: 'org-1',
      role: 'AGENT',
      sessionId: 'session-1',
    },
  } as AuthenticatedRequest;

  beforeEach(async () => {
    customersService = {
      create: jest.fn(),
      findAll: jest.fn(),
      findOne: jest.fn(),
      update: jest.fn(),
      remove: jest.fn(),
    };

    const module: TestingModule = await Test.createTestingModule({
      controllers: [CustomersController],
      providers: [{ provide: CustomersService, useValue: customersService }],
    }).compile();

    controller = module.get<CustomersController>(CustomersController);
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });

  it('delegates CRUD calls with authenticated organizationId', async () => {
    await controller.create(mockReq, {
      name: 'John Smith',
      email: 'john@example.com',
    });
    expect(customersService.create).toHaveBeenCalledWith('org-1', {
      name: 'John Smith',
      email: 'john@example.com',
    });

    await controller.findAll(mockReq, { page: 1, limit: 10 });
    expect(customersService.findAll).toHaveBeenCalledWith('org-1', {
      page: 1,
      limit: 10,
    });

    await controller.findOne(mockReq, 'cust-1');
    expect(customersService.findOne).toHaveBeenCalledWith('org-1', 'cust-1');

    await controller.update(mockReq, 'cust-1', { name: 'Jane' });
    expect(customersService.update).toHaveBeenCalledWith('org-1', 'cust-1', {
      name: 'Jane',
    });

    await controller.remove(mockReq, 'cust-1');
    expect(customersService.remove).toHaveBeenCalledWith('org-1', 'cust-1');
  });
});

describe('CustomersController HTTP Pipeline & Validation', () => {
  let app: INestApplication<App>;
  let jwtService: JwtService;
  let prismaService: {
    authSession: { findUnique: jest.Mock };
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
  const userId = '33333333-3333-4333-8333-333333333333';
  const sessionId = '44444444-4444-4444-8444-444444444444';

  beforeEach(async () => {
    prismaService = {
      authSession: { findUnique: jest.fn() },
      customer: {
        create: jest.fn(),
        findMany: jest.fn(),
        count: jest.fn(),
        findFirst: jest.fn(),
      },
      $transaction: jest.fn(),
    };

    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          ignoreEnvFile: true,
          load: [
            () => ({
              NODE_ENV: 'test',
              JWT_SECRET: TEST_JWT_SECRET,
              JWT_EXPIRES_IN: '15m',
              JWT_REFRESH_EXPIRES_IN: '7d',
            }),
          ],
        }),
        PrismaModule,
        AuthModule,
        CustomersModule,
      ],
    })
      .overrideProvider(PrismaService)
      .useValue(prismaService)
      .compile();

    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api');
    app.use(cookieParser());
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );

    await app.init();
    jwtService = moduleFixture.get<JwtService>(JwtService);
  });

  afterEach(async () => {
    if (app) {
      await app.close();
    }
  });

  const getBearerToken = async (targetOrgId = orgId) => {
    prismaService.authSession.findUnique.mockResolvedValue({
      id: sessionId,
      userId,
      organizationId: targetOrgId,
      expiresAt: new Date(Date.now() + 60_000),
      revokedAt: null,
      user: {
        id: userId,
        email: 'agent@supportiq.test',
        status: UserStatus.ACTIVE,
        memberships: [
          {
            organizationId: targetOrgId,
            role: OrganizationRole.AGENT,
            status: 'ACTIVE',
          },
        ],
      },
    });

    return jwtService.signAsync(
      {
        sub: userId,
        email: 'agent@supportiq.test',
        organizationId: targetOrgId,
        role: 'AGENT',
        sid: sessionId,
      },
      { secret: TEST_JWT_SECRET, expiresIn: '15m' },
    );
  };

  it('rejects unauthenticated requests on all customer endpoints with 401', async () => {
    await request(app.getHttpServer()).post('/api/customers').expect(401);
    await request(app.getHttpServer()).get('/api/customers').expect(401);
    await request(app.getHttpServer())
      .get(`/api/customers/${customerId}`)
      .expect(401);
    await request(app.getHttpServer())
      .patch(`/api/customers/${customerId}`)
      .expect(401);
    await request(app.getHttpServer())
      .delete(`/api/customers/${customerId}`)
      .expect(401);
  });

  it('POST /api/customers validates payload, rejects organizationId, and creates customer (201)', async () => {
    const token = await getBearerToken();

    // Reject client-supplied organizationId
    await request(app.getHttpServer())
      .post('/api/customers')
      .set('Authorization', `Bearer ${token}`)
      .send({
        name: 'John Smith',
        email: 'john@example.com',
        organizationId: '99999999-9999-4999-8999-999999999999',
      })
      .expect(400);

    // Reject invalid input (short name & invalid email)
    await request(app.getHttpServer())
      .post('/api/customers')
      .set('Authorization', `Bearer ${token}`)
      .send({
        name: 'J',
        email: 'not-an-email',
      })
      .expect(400);

    const createdRecord = {
      id: customerId,
      organizationId: orgId,
      name: 'John Smith',
      email: 'john@example.com',
      phone: '+94771234567',
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    prismaService.customer.create.mockResolvedValue(createdRecord);

    const res = await request(app.getHttpServer())
      .post('/api/customers')
      .set('Authorization', `Bearer ${token}`)
      .send({
        name: '  John Smith  ',
        email: '  JOHN@Example.com ',
        phone: '+94771234567',
      })
      .expect(201);

    expect(res.body).toMatchObject({
      id: customerId,
      organizationId: orgId,
      name: 'John Smith',
      email: 'john@example.com',
      phone: '+94771234567',
    });
  });

  it('POST /api/customers returns 409 for duplicate email within organization', async () => {
    const token = await getBearerToken();
    prismaService.customer.create.mockRejectedValue({ code: 'P2002' });

    await request(app.getHttpServer())
      .post('/api/customers')
      .set('Authorization', `Bearer ${token}`)
      .send({
        name: 'John Smith',
        email: 'john@example.com',
      })
      .expect(409);
  });

  it('GET /api/customers validates query params and returns paginated results', async () => {
    const token = await getBearerToken();

    await request(app.getHttpServer())
      .get('/api/customers?limit=101')
      .set('Authorization', `Bearer ${token}`)
      .expect(400);

    await request(app.getHttpServer())
      .get('/api/customers?sortBy=passwordHash')
      .set('Authorization', `Bearer ${token}`)
      .expect(400);

    prismaService.customer.findMany.mockResolvedValue([
      {
        id: customerId,
        organizationId: orgId,
        name: 'John Smith',
        email: 'john@example.com',
        phone: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    ]);
    prismaService.customer.count.mockResolvedValue(1);

    const res = await request(app.getHttpServer())
      .get('/api/customers?search=john&page=1&limit=10&sortBy=name&sortOrder=asc')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    expect(res.body).toMatchObject({
      meta: {
        totalCount: 1,
        currentPage: 1,
        limit: 10,
        totalPages: 1,
      },
    });
    expect(Array.isArray((res.body as { data: unknown[] }).data)).toBe(true);
  });

  it('GET /api/customers/:id validates UUID and returns 404 when missing or in another org', async () => {
    const token = await getBearerToken();

    await request(app.getHttpServer())
      .get('/api/customers/not-a-uuid')
      .set('Authorization', `Bearer ${token}`)
      .expect(400);

    prismaService.customer.findFirst.mockResolvedValue(null);

    await request(app.getHttpServer())
      .get(`/api/customers/${customerId}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(404);
  });

  it('PATCH /api/customers/:id rejects organizationId changes and unknown fields', async () => {
    const token = await getBearerToken();

    await request(app.getHttpServer())
      .patch(`/api/customers/${customerId}`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        organizationId: '99999999-9999-4999-8999-999999999999',
      })
      .expect(400);

    await request(app.getHttpServer())
      .patch(`/api/customers/${customerId}`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        unknownField: 'nope',
      })
      .expect(400);
  });

  it('DELETE /api/customers/:id returns 409 when tickets are associated and 200 when clean', async () => {
    const token = await getBearerToken();

    prismaService.$transaction.mockImplementationOnce(
      async (callback: (tx: any) => Promise<any>) => {
        return callback({
          customer: {
            findFirst: jest.fn().mockResolvedValue({ id: customerId }),
            deleteMany: jest.fn(),
          },
          ticket: {
            count: jest.fn().mockResolvedValue(1),
          },
        });
      },
    );

    await request(app.getHttpServer())
      .delete(`/api/customers/${customerId}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(409);

    prismaService.$transaction.mockImplementationOnce(
      async (callback: (tx: any) => Promise<any>) => {
        return callback({
          customer: {
            findFirst: jest.fn().mockResolvedValue({ id: customerId }),
            deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
          },
          ticket: {
            count: jest.fn().mockResolvedValue(0),
          },
        });
      },
    );

    const deleteRes = await request(app.getHttpServer())
      .delete(`/api/customers/${customerId}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    expect(deleteRes.body).toEqual({
      message: 'Customer deleted successfully',
      id: customerId,
    });
  });
});
