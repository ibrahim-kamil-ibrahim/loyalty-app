import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { describe, expect, it } from 'vitest';
import { RegisterCustomerInput } from './dto/admin.input.js';

/**
 * POST /admin/customers accepts a phone number alone: full name and email are
 * optional (blank form fields are treated as "not provided").
 */
describe('RegisterCustomerInput DTO', () => {
  it('accepts a phone-only payload', async () => {
    const input = plainToInstance(RegisterCustomerInput, { phone: '0911123456' });
    expect(input.phone).toBe('+251911123456');
    expect(await validate(input)).toHaveLength(0);
  });

  it('treats blank full name and email as not provided', async () => {
    const input = plainToInstance(RegisterCustomerInput, {
      phone: '+251911123456',
      fullName: '   ',
      email: '',
    });
    expect(input.fullName).toBeUndefined();
    expect(input.email).toBeUndefined();
    expect(await validate(input)).toHaveLength(0);
  });

  it('accepts full name and email when supplied', async () => {
    const input = plainToInstance(RegisterCustomerInput, {
      phone: '0911123456',
      fullName: '  Selam Tesfaye  ',
      email: 'selam@example.et',
    });
    expect(input.fullName).toBe('Selam Tesfaye');
    expect(input.email).toBe('selam@example.et');
    expect(await validate(input)).toHaveLength(0);
  });

  it('rejects a missing or malformed phone number', async () => {
    const missing = plainToInstance(RegisterCustomerInput, {});
    expect((await validate(missing)).length).toBeGreaterThan(0);

    const malformed = plainToInstance(RegisterCustomerInput, { phone: '12345' });
    expect((await validate(malformed)).length).toBeGreaterThan(0);
  });

  it('rejects an invalid email even though the field is optional', async () => {
    const input = plainToInstance(RegisterCustomerInput, {
      phone: '+251911123456',
      email: 'not-an-email',
    });
    expect((await validate(input)).length).toBeGreaterThan(0);
  });

  it('rejects a full name shorter than 2 characters', async () => {
    const input = plainToInstance(RegisterCustomerInput, {
      phone: '+251911123456',
      fullName: 'A',
    });
    expect((await validate(input)).length).toBeGreaterThan(0);
  });

  it('rejects a password — customers sign in with phone + OTP', async () => {
    const input = plainToInstance(RegisterCustomerInput, {
      phone: '+251911123456',
      password: 'secret123',
    });
    // Same whitelist rules the app's global ValidationPipe runs with.
    const errors = await validate(input, { whitelist: true, forbidNonWhitelisted: true });
    expect(errors.length).toBeGreaterThan(0);
  });
});
