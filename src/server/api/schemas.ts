import { z } from 'zod';

export const ServiceIdParamSchema = z
  .string()
  .min(1)
  .max(120)
  .regex(/^[a-z0-9-_]+$/);

export const CliArgsSchema = z.object({
  targetDir: z.string().min(1),
  port: z.number().int().min(0).max(65535),
  openBrowser: z.boolean(),
});

export type CliArgs = z.infer<typeof CliArgsSchema>;

export const LogStreamQuerySchema = z.object({
  serviceId: ServiceIdParamSchema.optional(),
  sinceId: z.number().int().min(0).default(0),
});

export const FsListQuerySchema = z.object({
  path: z.string().max(1024).optional(),
  showHidden: z
    .enum(['true', 'false'])
    .optional()
    .transform((value) => value === 'true'),
});

export const WorkspaceSelectSchema = z.object({
  path: z.string().trim().min(1).max(1024),
});
