import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';

import { PrismaService } from '../../database/prisma.service';
import type { Prisma } from '../../generated/prisma/client';
import { CreateCustomerDto } from './dto/create-customer.dto';
import {
  CustomerSortField,
  QueryCustomersDto,
  SortOrder,
} from './dto/query-customers.dto';
import { UpdateCustomerDto } from './dto/update-customer.dto';

const CUSTOMER_SELECT = {
  id: true,
  organizationId: true,
  name: true,
  email: true,
  phone: true,
  createdAt: true,
  updatedAt: true,
} as const;

export interface CustomerRecord {
  id: string;
  organizationId: string;
  name: string;
  email: string;
  phone: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface PaginatedCustomersResponse {
  data: CustomerRecord[];
  meta: {
    totalCount: number;
    currentPage: number;
    limit: number;
    totalPages: number;
  };
}

@Injectable()
export class CustomersService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Creates a new customer scoped strictly to the authenticated organization.
   */
  async create(
    organizationId: string,
    dto: CreateCustomerDto,
  ): Promise<CustomerRecord> {
    const name = dto.name.trim();
    const email = dto.email.trim().toLowerCase();
    const phone =
      dto.phone !== undefined ? dto.phone.trim() || null : null;

    try {
      return await this.prisma.customer.create({
        data: {
          organizationId,
          name,
          email,
          phone,
        },
        select: CUSTOMER_SELECT,
      });
    } catch (error) {
      if (this.getPrismaErrorCode(error) === 'P2002') {
        throw new ConflictException(
          'A customer with this email already exists in your organization',
        );
      }
      throw error;
    }
  }

  /**
   * Lists customers for the authenticated organization with pagination,
   * case-insensitive search on name/email, and validated sorting.
   */
  async findAll(
    organizationId: string,
    query: QueryCustomersDto,
  ): Promise<PaginatedCustomersResponse> {
    const page = query.page ?? 1;
    const limit = Math.min(query.limit ?? 10, 100);
    const skip = (page - 1) * limit;
    const search = query.search?.trim();
    const sortBy: CustomerSortField = query.sortBy ?? 'createdAt';
    const sortOrder: SortOrder = query.sortOrder ?? 'desc';

    const where: Prisma.CustomerWhereInput = {
      organizationId,
      ...(search
        ? {
            OR: [
              { name: { contains: search, mode: 'insensitive' } },
              { email: { contains: search, mode: 'insensitive' } },
            ],
          }
        : {}),
    };

    const orderBy: Prisma.CustomerOrderByWithRelationInput = {
      [sortBy]: sortOrder,
    };

    const [customers, totalCount] = await Promise.all([
      this.prisma.customer.findMany({
        where,
        orderBy,
        skip,
        take: limit,
        select: CUSTOMER_SELECT,
      }),
      this.prisma.customer.count({ where }),
    ]);

    const totalPages = totalCount === 0 ? 0 : Math.ceil(totalCount / limit);

    return {
      data: customers,
      meta: {
        totalCount,
        currentPage: page,
        limit,
        totalPages,
      },
    };
  }

  /**
   * Retrieves a single customer belonging to the authenticated organization.
   */
  async findOne(organizationId: string, id: string): Promise<CustomerRecord> {
    let customer: CustomerRecord | null;

    try {
      customer = await this.prisma.customer.findFirst({
        where: { id, organizationId },
        select: CUSTOMER_SELECT,
      });
    } catch (error) {
      if (this.getPrismaErrorCode(error) === 'P2023') {
        throw new NotFoundException('Customer not found');
      }
      throw error;
    }

    if (!customer) {
      throw new NotFoundException('Customer not found');
    }

    return customer;
  }

  /**
   * Updates mutable customer fields strictly within the authenticated organization.
   */
  async update(
    organizationId: string,
    id: string,
    dto: UpdateCustomerDto,
  ): Promise<CustomerRecord> {
    const data: Prisma.CustomerUpdateManyMutationInput = {};

    if (dto.name !== undefined) {
      data.name = dto.name.trim();
    }
    if (dto.email !== undefined) {
      data.email = dto.email.trim().toLowerCase();
    }
    if (dto.phone !== undefined) {
      data.phone = dto.phone === null ? null : dto.phone.trim() || null;
    }

    try {
      return await this.prisma.$transaction(async (tx) => {
        const existing = await tx.customer.findFirst({
          where: { id, organizationId },
          select: CUSTOMER_SELECT,
        });

        if (!existing) {
          throw new NotFoundException('Customer not found');
        }

        if (Object.keys(data).length === 0) {
          return existing;
        }

        const updated = await tx.customer.updateMany({
          where: { id, organizationId },
          data,
        });

        if (updated.count === 0) {
          throw new NotFoundException('Customer not found');
        }

        const customer = await tx.customer.findFirst({
          where: { id, organizationId },
          select: CUSTOMER_SELECT,
        });

        if (!customer) {
          throw new NotFoundException('Customer not found');
        }

        return customer;
      });
    } catch (error) {
      const code = this.getPrismaErrorCode(error);
      if (code === 'P2002') {
        throw new ConflictException(
          'A customer with this email already exists in your organization',
        );
      }
      if (code === 'P2025' || code === 'P2023') {
        throw new NotFoundException('Customer not found');
      }
      throw error;
    }
  }

  /**
   * Deletes a customer in the authenticated organization only if no tickets reference it.
   */
  async remove(
    organizationId: string,
    id: string,
  ): Promise<{ message: string; id: string }> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const existing = await tx.customer.findFirst({
          where: { id, organizationId },
          select: { id: true },
        });

        if (!existing) {
          throw new NotFoundException('Customer not found');
        }

        const ticketCount = await tx.ticket.count({
          where: {
            customerId: id,
            organizationId,
          },
        });

        if (ticketCount > 0) {
          throw new ConflictException(
            'Customer cannot be deleted while associated tickets exist',
          );
        }

        const deleted = await tx.customer.deleteMany({
          where: { id, organizationId },
        });

        if (deleted.count === 0) {
          throw new NotFoundException('Customer not found');
        }

        return {
          message: 'Customer deleted successfully',
          id,
        };
      });
    } catch (error) {
      const code = this.getPrismaErrorCode(error);
      if (code === 'P2003') {
        throw new ConflictException(
          'Customer cannot be deleted while associated tickets exist',
        );
      }
      if (code === 'P2025' || code === 'P2023') {
        throw new NotFoundException('Customer not found');
      }
      throw error;
    }
  }

  private getPrismaErrorCode(error: unknown): string | undefined {
    if (
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      typeof (error as { code?: unknown }).code === 'string'
    ) {
      return (error as { code: string }).code;
    }
    return undefined;
  }
}
