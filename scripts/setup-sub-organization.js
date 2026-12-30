/**
 * Setup Sub-Organization and Assign User
 *
 * This script creates a sub-organization under an organization and assigns a user to it.
 *
 * Usage: node scripts/setup-sub-organization.js --confirm-host=<database host> \
 *   --organization-title=<title> --sub-organization-title=<title> --user-id=<user record id>
 */

import { PrismaClient } from '@prisma/client';
import dotenv from 'dotenv';
import scriptGuard from './lib/scriptGuard.cjs';

// Load environment variables
dotenv.config();

// One-off script that changes data: stop unless the operator named the database host
scriptGuard.guardWrites();

const ORGANIZATION_TITLE = scriptGuard.requireArg('organization-title', 'the organization title');
const SUB_ORGANIZATION_TITLE = scriptGuard.requireArg('sub-organization-title', 'the new sub-organization title');
const USER_ID = scriptGuard.requireArg('user-id', 'the user record id');

const prisma = new PrismaClient();

async function setupSubOrganization() {
  try {
    console.log('🔧 Setting up sub-organization...\n');

    // Step 1: Find the organization
    console.log('📋 Finding the organization...');
    const testOrg = await prisma.organizations.findFirst({
      where: { title: ORGANIZATION_TITLE }
    });

    if (!testOrg) {
      console.error('❌ Organization not found. Run sync-workos-organizations.js first.');
      process.exit(1);
    }

    console.log(`✅ Found organization: ${testOrg.title} (ID: ${testOrg.id})\n`);

    // Step 2: Check if sub-organization already exists
    console.log('📋 Checking for existing sub-organization...');
    let subOrg = await prisma.sub_organizations.findFirst({
      where: { organizationId: testOrg.id, title: SUB_ORGANIZATION_TITLE }
    });

    if (subOrg) {
      console.log(`✅ Sub-organization already exists: ${subOrg.title} (ID: ${subOrg.id})\n`);
    } else {
      // Create sub-organization
      console.log(`📝 Creating sub-organization "${SUB_ORGANIZATION_TITLE}"...`);
      subOrg = await prisma.sub_organizations.create({
        data: {
          title: SUB_ORGANIZATION_TITLE,
          description: `Sub-organization of ${testOrg.title}`,
          organizationId: testOrg.id,
          createdBy: 'system',
          updatedby: 'system',
          createdAt: new Date(),
          lastUpdated: new Date()
        }
      });
      console.log(`✅ Created sub-organization: ${subOrg.title} (ID: ${subOrg.id})\n`);
    }

    // Step 3: Find user to assign
    console.log('👤 Finding user to assign...');
    const user = await prisma.user.findUnique({
      where: { id: USER_ID }
    });

    if (!user) {
      console.error('❌ User not found.');
      process.exit(1);
    }

    console.log(`✅ Found user: ${user.email} (${user.name})\n`);

    // Step 4: Assign user to sub-organization
    if (user.sub_organizationId === subOrg.id) {
      console.log(`✅ User already assigned to sub-organization: ${subOrg.title}\n`);
    } else {
      console.log(`📝 Assigning user to sub-organization...`);
      await prisma.user.update({
        where: { id: user.id },
        data: { sub_organizationId: subOrg.id }
      });
      console.log(`✅ User assigned to sub-organization: ${subOrg.title}\n`);
    }

    // Step 5: Display summary
    console.log('📊 Summary:');
    console.log(`   Organization: ${testOrg.title}`);
    console.log(`   Sub-Organization: ${subOrg.title}`);
    console.log(`   User: ${user.name} (${user.email})`);
    console.log(`   User assigned to: ${subOrg.title}\n`);

    console.log('✅ Setup complete!');
    console.log('💡 Now refresh your claims by clicking "Refresh with WorkOS" in the app.\n');

  } catch (error) {
    console.error('❌ Error setting up sub-organization:', error);
    throw error;
  } finally {
    await prisma.$disconnect();
  }
}

// Run the setup
setupSubOrganization()
  .then(() => {
    process.exit(0);
  })
  .catch((error) => {
    console.error('Failed to setup sub-organization:', error);
    process.exit(1);
  });
