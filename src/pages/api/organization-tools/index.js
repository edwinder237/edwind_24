import { createHandler } from '../../../lib/api/createHandler';
import { subOrganizationForNew } from '../../../lib/prisma/tenancy.js';
import prisma from '../../../lib/prisma';
import { logFailure } from '../../../lib/errors/errorLog.js';

export default createHandler({
  scope: 'org',
  GET: async (req, res) => {
    const { orgContext } = req;

    const tools = await prisma.organization_tools.findMany({
      where: {
        sub_organizationId: { in: orgContext.subOrganizationIds },
        isActive: true
      },
      orderBy: { name: 'asc' }
    });
    return res.json(tools);
  },
  POST: async (req, res) => {
    const { orgContext } = req;
    const { name, toolType, toolUrl, toolDescription, icon, sub_organizationId } = req.body;

    if (!name?.trim()) {
      return res.status(400).json({ error: 'Tool name is required' });
    }

    const targetSubOrgId = sub_organizationId || subOrganizationForNew(orgContext);

    if (!orgContext.subOrganizationIds.includes(targetSubOrgId)) {
      return res.status(403).json({ error: 'Invalid sub-organization' });
    }

    try {
      const tool = await prisma.organization_tools.create({
        data: {
          name: name.trim(),
          toolType: toolType || null,
          toolUrl: toolUrl || null,
          toolDescription: toolDescription || null,
          icon: icon || null,
          sub_organizationId: targetSubOrgId,
          createdBy: orgContext.userId
        }
      });
      return res.status(201).json(tool);
    } catch (error) {
      if (error.code === 'P2002') {
        return res.status(409).json({ error: 'A tool with this name already exists in this organization' });
      }
      logFailure('Error creating organization tool:', error, req);
      return res.status(500).json({ error: 'Failed to create organization tool' });
    }
  }
});
