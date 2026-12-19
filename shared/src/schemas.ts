import { z } from 'zod';
import { ACCESS_SECTIONS } from './access.js';

const sectionCodes = ACCESS_SECTIONS.map((s) => s.code) as [string, ...string[]];

export const LanguageSchema = z.enum(['en', 'hi', 'gu']);
export type Language = z.infer<typeof LanguageSchema>;

export const UsernameSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9._-]{3,32}$/, 'Use 3 to 32 letters, numbers, dot, dash or underscore');

export const PasswordSchema = z.string().min(8, 'At least 8 characters').max(200);

export const LoginRequest = z.object({
  username: UsernameSchema,
  password: z.string().min(1).max(200),
});
export type LoginRequest = z.infer<typeof LoginRequest>;

export const GrantSchema = z.object({
  section: z.enum(sectionCodes),
  view: z.boolean(),
  edit: z.boolean(),
});

export const FirstRunSetupRequest = z.object({
  organisationName: z.string().trim().min(2).max(200),
  /** Short code used in patient IDs, for example AVC in AVC-26-000123. */
  organisationCode: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{2,6}$/, 'Use 2 to 6 capital letters'),
  branchName: z.string().trim().min(2).max(200),
  admin: z.object({
    username: UsernameSchema,
    displayName: z.string().trim().min(2).max(120),
    password: PasswordSchema,
  }),
});
export type FirstRunSetupRequest = z.infer<typeof FirstRunSetupRequest>;

export const CreateUserRequest = z.object({
  username: UsernameSchema,
  displayName: z.string().trim().min(2).max(120),
  password: PasswordSchema,
  language: LanguageSchema.default('en'),
  /** Optional template code (FAB-ROLE-xx) to fill the grid. */
  template: z.string().optional(),
  grants: z.array(GrantSchema).optional(),
});
export type CreateUserRequest = z.infer<typeof CreateUserRequest>;

export const UpdateUserRequest = z.object({
  displayName: z.string().trim().min(2).max(120).optional(),
  language: LanguageSchema.optional(),
  active: z.boolean().optional(),
  password: PasswordSchema.optional(),
});
export type UpdateUserRequest = z.infer<typeof UpdateUserRequest>;

export const SetGrantsRequest = z.object({
  grants: z.array(GrantSchema),
});
export type SetGrantsRequest = z.infer<typeof SetGrantsRequest>;

export interface SessionUser {
  id: string;
  username: string;
  displayName: string;
  language: Language;
  organisationId: string;
  /** The branch this session works in (an all-branches user can switch it). */
  branchId: string;
  /** The user's own branch. */
  homeBranchId?: string;
  /** Sees every branch and may switch (the owner); others see only their own branch. */
  allBranches?: boolean;
  grants: { section: string; view: boolean; edit: boolean }[];
}

export interface UserSummary {
  id: string;
  username: string;
  displayName: string;
  language: Language;
  active: boolean;
  createdAt: string;
  grants: { section: string; view: boolean; edit: boolean }[];
}

export interface ActivityEntry {
  seq: number;
  at: string;
  userId: string | null;
  username: string | null;
  workstation: string | null;
  action: string;
  entity: string;
  entityId: string | null;
  section: string | null;
  before: unknown;
  after: unknown;
  hash: string;
}

export interface HealthReport {
  ok: boolean;
  version: string;
  database: { ok: boolean; sizeBytes: number | null };
  masters: {
    packVersion: string | null;
    loadedAt: string | null;
    gatePassed: boolean | null;
    counts: Record<string, number>;
  };
  backup: {
    configured: boolean;
    lastSuccessAt: string | null;
    overdue: boolean;
  };
  disk: { freeBytes: number | null };
  setupDone: boolean;
}
