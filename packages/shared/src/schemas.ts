import { z } from 'zod';

const passwordSchema = z
  .string()
  .min(8, 'Password must be at least 8 characters')
  .max(128, 'Password is too long');

const usernameSchema = z
  .string()
  .trim()
  .min(3, 'Username must be at least 3 characters')
  .max(32, 'Username must be at most 32 characters')
  .regex(/^[a-zA-Z0-9._-]+$/, 'Username may contain only letters, numbers, dot, underscore, and hyphen')
  .transform((v) => v.toLowerCase());

export const registerSchema = z
  .object({
    fullName: z.string().trim().min(2, 'Full name is required').max(100),
    username: usernameSchema,
    password: passwordSchema,
    confirmPassword: z.string(),
    email: z.string().trim().email('Invalid email').optional().or(z.literal('')),
    phone: z.string().trim().max(24).optional().or(z.literal('')),
  })
  .refine((d) => d.password === d.confirmPassword, {
    message: 'Passwords do not match',
    path: ['confirmPassword'],
  });

export const loginSchema = z.object({
  identifier: z.string().trim().min(1, 'User ID or username is required').max(64),
  password: z.string().min(1, 'Password is required').max(128),
});

export const changePasswordSchema = z
  .object({
    currentPassword: z.string().min(1, 'Current password is required'),
    newPassword: passwordSchema,
    confirmPassword: z.string(),
  })
  .refine((d) => d.newPassword === d.confirmPassword, {
    message: 'Passwords do not match',
    path: ['confirmPassword'],
  });

export const recoverPasswordSchema = z
  .object({
    identifier: z.string().trim().min(1, 'User ID or username is required'),
    recoveryCode: z.string().trim().min(8, 'Recovery code is required'),
    newPassword: passwordSchema,
  });

export const updateProfileSchema = z.object({
  fullName: z.string().trim().min(2).max(100).optional(),
  email: z.string().trim().email().optional().or(z.literal('')),
  phone: z.string().trim().max(24).optional().or(z.literal('')),
});

export const adminCreateUserSchema = z.object({
  fullName: z.string().trim().min(2).max(100),
  username: usernameSchema,
  password: passwordSchema,
  role: z.enum(['SUPER_ADMIN', 'TEACHER', 'STUDENT']),
  email: z.string().trim().email().optional().or(z.literal('')),
  phone: z.string().trim().max(24).optional().or(z.literal('')),
});

export const adminUpdateUserSchema = z.object({
  fullName: z.string().trim().min(2).max(100).optional(),
  role: z.enum(['SUPER_ADMIN', 'TEACHER', 'STUDENT']).optional(),
  status: z.enum(['ACTIVE', 'DISABLED']).optional(),
  email: z.string().trim().email().optional().or(z.literal('')),
  phone: z.string().trim().max(24).optional().or(z.literal('')),
  resetPassword: passwordSchema.optional(),
});

export const updateSettingsSchema = z.object({
  appName: z.string().trim().min(2).max(60).optional(),
  publicRegistrationEnabled: z.boolean().optional(),
  maxFileSizeMb: z.number().int().min(1).max(500).optional(),
  defaultScreenQuality: z.enum(['low', 'balanced', 'high', 'motion']).optional(),
});

export const meetingPermissionsSchema = z.object({
  allowStudentMic: z.boolean().optional(),
  allowStudentCamera: z.boolean().optional(),
  allowStudentScreenShare: z.boolean().optional(),
  allowStudentFileShare: z.boolean().optional(),
  allowStudentLiveText: z.boolean().optional(),
});

export const createMeetingSchema = z.object({
  title: z.string().trim().min(2, 'Meeting title is required').max(120),
  description: z.string().trim().max(500).optional().or(z.literal('')),
  password: z.string().max(64).optional().or(z.literal('')),
  isPublic: z.boolean().default(true),
  maxParticipants: z.number().int().min(2).max(100).default(30),
  permissions: meetingPermissionsSchema.optional(),
});

export const joinMeetingSchema = z.object({
  meetingCode: z.string().trim().min(3, 'Meeting ID is required').max(32),
  password: z.string().max(64).optional(),
  inviteToken: z.string().max(128).optional(),
});

export const publishTextSchema = z.object({
  meetingId: z.string().min(1),
  content: z.string().trim().min(1, 'Text cannot be empty').max(4000),
  isLiveBanner: z.boolean().default(true),
});

export const screenRequestSchema = z.object({
  meetingId: z.string().min(1),
  targetUserId: z.string().min(1),
  message: z.string().trim().max(200).optional(),
});

export const screenRespondSchema = z.object({
  permissionId: z.string().min(1),
  accepted: z.boolean(),
});
