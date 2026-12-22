import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { App } from 'supertest/types';

import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/database/prisma.service';

describe('Customers API Multi-Tenant (e2e against PostgreSQL)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;

  const createdOrgIds: string[] = [];
  const createdUserIds: string[] = [];
  const runSuffix = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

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
    prisma = moduleFixture.get<PrismaService>(PrismaService);
  });

  afterAll(async () => {
    if (prisma) {
      if (createdOrgIds.length > 0) {
        await prisma.ticket.deleteMany({
          where: { organizationId: { in: createdOrgIds } },
        });
        await prisma.customer.deleteMany({
          where: { organizationId: { in: createdOrgIds } },
        });
        await prisma.organization.deleteMany({
          where: { id: { in: createdOrgIds } },
        });
      }
      if (createdUserIds.length > 0) {
        await prisma.user.deleteMany({
          where: { id: { in: createdUserIds } },
        });
      }
    }
    if (app) {
      await app.close();
    }
  });

  it('enforces CRUD, search/pagination, email uniqueness per org, cross-tenant isolation, and ticket deletion guard', async () => {
    const password = 'CustomerE2ePassword123!';

    // Register Org A and Org B
    const regA = await request(app.getHttpServer())
      .post('/api/auth/register')
      .send({
        organizationName: `Cust Org A ${runSuffix}`,
        organizationSlug: `cust-org-a-${runSuffix}`,
        firstName: 'Alice',
        lastName: 'Owner',
        email: `alice-${runSuffix}@orga.test`,
        password,
      })
      .expect(201);

    const regB = await request(app.getHttpServer())
      .post('/api/auth/register')
      .send({
        organizationName: `Cust Org B ${runSuffix}`,
        organizationSlug: `cust-org-b-${runSuffix}`,
        firstName: 'Bob',
        lastName: 'Owner',
        email: `bob-${runSuffix}@orgb.test`,
        password,
      })
      .expect(201);

    const bodyA = regA.body as {
      accessToken: string;
      user: { id: string };
      organization: { id: string };
    };
    const bodyB = regB.body as {
      accessToken: string;
      user: { id: string };
      organization: { id: string };
    };

    createdUserIds.push(bodyA.user.id, bodyB.user.id);
    createdOrgIds.push(bodyA.organization.id, bodyB.organization.id);

    // 1. Create customer in Org A (email normalized to lowercase)
    const createResA = await request(app.getHttpServer())
      .post('/api/customers')
      .set('Authorization', `Bearer ${bodyA.accessToken}`)
      .send({
        name: '  John Smith  ',
        email: 'John.Smith@Example.COM',
        phone: '+94771234567',
      })
      .expect(201);

    const customerA = createResA.body as {
      id: string;
      organizationId: string;
      email: string;
    };
    expect(customerA.organizationId).toBe(bodyA.organization.id);
    expect(customerA.email).toBe('john.smith@example.com');

    // 2. Duplicate email in Org A -> 409 Conflict
    await request(app.getHttpServer())
      .post('/api/customers')
      .set('Authorization', `Bearer ${bodyA.accessToken}`)
      .send({
        name: 'Duplicate John',
        email: 'john.smith@example.com',
      })
      .expect(409);

    // 3. Same email in Org B is allowed (tenant-scoped uniqueness)
    const createResB = await request(app.getHttpServer())
      .post('/api/customers')
      .set('Authorization', `Bearer ${bodyB.accessToken}`)
      .send({
        name: 'Org B John',
        email: 'john.smith@example.com',
      })
      .expect(201);
    const customerB = createResB.body as { id: string; organizationId: string };
    expect(customerB.organizationId).toBe(bodyB.organization.id);

    // 4. Cross-tenant isolation: Org B cannot read, update, or delete Org A's customer
    await request(app.getHttpServer())
      .get(`/api/customers/${customerA.id}`)
      .set('Authorization', `Bearer ${bodyB.accessToken}`)
      .expect(404);

    await request(app.getHttpServer())
      .patch(`/api/customers/${customerA.id}`)
      .set('Authorization', `Bearer ${bodyB.accessToken}`)
      .send({ name: 'Tampered' })
      .expect(404);

    await request(app.getHttpServer())
      .delete(`/api/customers/${customerA.id}`)
      .set('Authorization', `Bearer ${bodyB.accessToken}`)
      .expect(404);

    // 5. Search & pagination in Org A sees only Org A customers
    await request(app.getHttpServer())
      .post('/api/customers')
      .set('Authorization', `Bearer ${bodyA.accessToken}`)
      .send({
        name: 'Mary Jane',
        email: 'mary@example.com',
      })
      .expect(201);

    const listResA = await request(app.getHttpServer())
      .get('/api/customers?search=john&page=1&limit=10&sortBy=name&sortOrder=asc')
      .set('Authorization', `Bearer ${bodyA.accessToken}`)
      .expect(200);

    const listBodyA = listResA.body as {
      data: Array<{ id: string; organizationId: string }>;
      meta: { totalCount: number; currentPage: number; limit: number; totalPages: number };
    };
    expect(listBodyA.meta).toEqual({
      totalCount: 1,
      currentPage: 1,
      limit: 10,
      totalPages: 1,
    });
    expect(listBodyA.data[0].id).toBe(customerA.id);

    // 6. Update customer in Org A
    const patchResA = await request(app.getHttpServer())
      .patch(`/api/customers/${customerA.id}`)
      .set('Authorization', `Bearer ${bodyA.accessToken}`)
      .send({ name: 'Johnathan Smith', phone: '+94770000000' })
      .expect(200);
    expect((patchResA.body as { name: string }).name).toBe('Johnathan Smith');

    // 7. Create a ticket linked to customerA -> DELETE customerA must return 409
    await prisma.ticket.create({
      data: {
        organizationId: bodyA.organization.id,
        customerId: customerA.id,
        subject: 'Login issue',
        description: 'Cannot log in',
      },
    });

    await request(app.getHttpServer())
      .delete(`/api/customers/${customerA.id}`)
      .set('Authorization', `Bearer ${bodyA.accessToken}`)
      .expect(409);

    // Verify customerB (with no tickets) can be deleted cleanly
    await request(app.getHttpServer())
      .delete(`/api/customers/${customerB.id}`)
      .set('Authorization', `Bearer ${bodyB.accessToken}`)
      .expect(200);
  }, 30_000);
});
