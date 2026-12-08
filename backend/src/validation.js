import { z } from 'zod';

export class HttpError extends Error {
  constructor(status, message, code = 'HTTP_ERROR') {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export const idSchema = z.coerce.number().int().positive();

export const loginSchema = z.object({
  username: z.string().trim().max(120).optional().default(''),
  password: z.string().max(200).optional().default(''),
}).superRefine((data, ctx) => {
  const hasUser = Boolean(data.username);
  const hasPass = Boolean(data.password);
  if (hasUser !== hasPass) {
    ctx.addIssue({
      code: 'custom',
      path: [hasUser ? 'password' : 'username'],
      message: hasUser ? 'Password is required' : 'Username is required',
    });
  }
});

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1, 'Current password is required').max(200),
  newPassword: z.string().min(8, 'New password must be at least 8 characters').max(200),
});

export const scanSchema = z.object({
  token: z.string().trim().min(1, 'QR token is required').max(1000),
  checkpointId: idSchema,
});

export const paginationSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  size: z.coerce.number().int().min(1).max(100).default(50),
});

export const staffCreateSchema = z.object({
  name: z.string().trim().min(1, 'Name is required').max(120),
  username: z.string().trim().min(3, 'Username must be at least 3 characters').max(60)
    .regex(/^[a-zA-Z0-9._-]+$/, 'Username may only contain letters, numbers, dot, underscore or dash'),
  password: z.string().min(6, 'Password must be at least 6 characters').max(200),
  checkpointIds: z.array(idSchema).default([]),
  eventId: idSchema,
});

export const staffAssignSchema = z.object({
  checkpointIds: z.array(idSchema).default([]),
  eventId: idSchema,
});

export const sendQrSchema = z.object({
  mode: z.enum(['pending', 'failed', 'all']).default('pending'),
  participantIds: z.array(idSchema).max(100000).optional(),
  eventId: idSchema.optional(),
});

export const sendQrTestSchema = z.object({
  to: z.string().trim().email('Enter a valid email address').max(320),
});

const optionalEmail = z.union([
  z.string().trim().email('Enter a valid email address').max(320),
  z.literal(''),
  z.null(),
  z.undefined(),
]);

const optionalPhone = z.union([
  z.string().trim().regex(/^\d{10,15}$/, 'Phone must contain 10 to 15 digits'),
  z.literal(''),
  z.null(),
  z.undefined(),
]);

const optionalDob = z.union([
  z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date of birth must use YYYY-MM-DD'),
  z.literal(''),
  z.null(),
  z.undefined(),
]).superRefine((value, ctx) => {
  if (!value) return;
  const date = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
    ctx.addIssue({ code: 'custom', message: 'Enter a valid date of birth' });
    return;
  }
  const today = new Date().toISOString().slice(0, 10);
  if (value > today) ctx.addIssue({ code: 'custom', message: 'Date of birth cannot be in the future' });
  if (value < '1900-01-01') ctx.addIssue({ code: 'custom', message: 'Date of birth cannot be before 1900-01-01' });
});

export const participantCreateSchema = z.object({
  name: z.string().trim().min(1, 'Name is required').max(120),
  phone: optionalPhone,
  email: optionalEmail,
  date_of_birth: optionalDob,
  eventId: idSchema,
});

export const participantUpdateSchema = z.object({
  name: z.string().trim().min(1, 'Name is required').max(120),
  phone: optionalPhone,
  email: optionalEmail,
  date_of_birth: optionalDob,
  eventId: idSchema.optional(),
});

export const eventConfigSchema = z.object({
  name: z.string().trim().min(1, 'Event name is required').max(120),
  venue: z.string().trim().max(160).nullable(),
  description: z.string().trim().max(2000).nullable(),
  start_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
  end_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
  days: z.number().int().min(1).max(30),
  status: z.enum(['draft', 'active', 'closed']),
  entry_enabled: z.boolean(),
  entry_start_time: z.string().regex(/^\d{2}:\d{2}$/).nullable(),
  entry_end_time: z.string().regex(/^\d{2}:\d{2}$/).nullable(),
  food_enabled: z.boolean(),
  meals_per_day: z.array(z.array(z.string().trim().min(1).max(60))).min(1),
  certificate_enabled: z.boolean(),
  certificate_day: z.number().int().min(1).max(30).nullable(),
  kit_enabled: z.boolean(),
  custom: z.array(z.object({
    name: z.string().trim().min(1).max(80),
    day: z.number().int().min(1).max(30).nullable(),
    start_time: z.string().regex(/^\d{2}:\d{2}$/).nullable().optional(),
    end_time: z.string().regex(/^\d{2}:\d{2}$/).nullable().optional(),
  })).default([]),
});

export function parse(schema, data) {
  const result = schema.safeParse(data ?? {});
  if (result.success) return result.data;
  const message = result.error.issues
    .map((issue) => `${issue.path.join('.') || 'body'}: ${issue.message}`)
    .join('; ');
  throw new HttpError(400, message, 'VALIDATION_ERROR');
}

export function parseEventId(value) {
  const result = idSchema.safeParse(value);
  return result.success ? result.data : null;
}
