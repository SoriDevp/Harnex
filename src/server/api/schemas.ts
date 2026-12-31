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

export const WorkspaceIdParamSchema = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[a-z0-9-_]+$/);

export const LogStreamQuerySchema = z.object({
  workspaceId: WorkspaceIdParamSchema.optional(),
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

export const OpenApiSpecQuerySchema = z.object({
  url: z.string().trim().max(512).optional(),
});

export const OpenApiProxyRequestSchema = z.object({
  baseUrl: z.string().trim().min(1).max(256),
  method: z.enum(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']),
  path: z.string().trim().min(1).max(2048),
  headers: z.record(z.string(), z.string()).optional(),
  body: z.string().max(128 * 1024).optional(),
});
