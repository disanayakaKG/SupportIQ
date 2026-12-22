import { isUUID, Validate, ValidatorConstraint, ValidatorConstraintInterface } from 'class-validator';

@ValidatorConstraint({ name: 'nullableUuid', async: false })
class NullableUuidConstraint implements ValidatorConstraintInterface {
  validate(value: unknown): boolean {
    return value === null || (typeof value === 'string' && isUUID(value));
  }

  defaultMessage(): string {
    return 'assignedToUserId must be a valid UUID or null';
  }
}

export class AssignTicketDto {
  @Validate(NullableUuidConstraint)
  assignedToUserId!: string | null;
}
