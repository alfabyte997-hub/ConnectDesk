import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PrismaClient } from '@prisma/client';
import argon2 from 'argon2';
import crypto from 'node:crypto';
import { ROLES } from '@connectdesk/shared';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, '../../../.env') });
dotenv.config();

const prisma = new PrismaClient();

async function main() {
  const roleDefs = [
    { name: ROLES.SUPER_ADMIN, description: 'Full platform administration and settings control' },
    { name: ROLES.TEACHER, description: 'Meeting host, screen requests, file and live text publishing' },
    { name: ROLES.STUDENT, description: 'Meeting participant with consent-based sharing' },
  ];

  for (const r of roleDefs) {
    await prisma.role.upsert({
      where: { name: r.name },
      update: { description: r.description },
      create: r,
    });
  }

  const defaults: Record<string, string> = {
    app_name: process.env.APP_NAME || 'ConnectDesk',
    public_registration_enabled: 'true',
    max_file_size_mb: process.env.MAX_FILE_SIZE_MB || '50',
    default_screen_quality: 'balanced',
    user_code_seq: '100001',
    meeting_code_seq: '1',
  };

  for (const [key, value] of Object.entries(defaults)) {
    await prisma.systemSetting.upsert({
      where: { key },
      update: {},
      create: { key, value },
    });
  }

  const adminUsername = (process.env.SEED_ADMIN_USERNAME || 'admin').toLowerCase();
  const existingAdmin = await prisma.user.findUnique({ where: { username: adminUsername } });

  if (!existingAdmin) {
    const adminPassword = process.env.SEED_ADMIN_PASSWORD || 'ChangeMe@12345';
    const adminName = process.env.SEED_ADMIN_NAME || 'System Administrator';
    const adminRole = await prisma.role.findUniqueOrThrow({ where: { name: ROLES.SUPER_ADMIN } });
    const passwordHash = await argon2.hash(adminPassword, { type: argon2.argon2id });
    const recoveryCode = crypto.randomBytes(6).toString('hex').toUpperCase();
    const recoveryCodeHash = await argon2.hash(recoveryCode, { type: argon2.argon2id });

    const created = await prisma.user.create({
      data: {
        userCode: 'CD100000',
        fullName: adminName,
        username: adminUsername,
        passwordHash,
        recoveryCodeHash,
        roleId: adminRole.id,
        status: 'ACTIVE',
      },
    });

    console.log('Seeded Super Admin account:');
    console.log(`  User ID      : ${created.userCode}`);
    console.log(`  Username     : ${created.username}`);
    console.log(`  Password     : (from SEED_ADMIN_PASSWORD or ChangeMe@12345)`);
    console.log(`  Recovery Code: ${recoveryCode} (SAVE THIS SECURELY)`);
  } else {
    console.log(`Super Admin '${adminUsername}' already exists (${existingAdmin.userCode}).`);
  }
}

main()
  .catch((err) => {
    console.error('Seed failed:', err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
