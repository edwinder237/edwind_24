import { createHandler } from '../../../lib/api/createHandler';
import { id, optional, text } from '../../../lib/api/accepts.js';
import { logFailure } from '../../../lib/errors/errorLog.js';
import { nameOfDeleted } from '../../../lib/organization/deletedNames.js';

const TAKEN = 'A tool with this name already exists in this organization';
const query = { id: id('The tool\'s number') };

export default createHandler({
  scope: 'org',
  accepts: {
    GET: { query },
    PUT: {
      query,
      body: {
        name: optional(text('The name of the tool'), { empty: '' }), // and is refused below
        toolType: optional(text('The kind of tool')),
        toolUrl: optional(text('The address of the tool')),
        toolDescription: optional(text('The description')),
        icon: optional(text('The icon'))
      }
    },
    DELETE: { query }
  },
  GET: async (req, res) => {
    const { id: toolId } = req.query;
    const tool = await req.db.organization_tools.findFirst({ where: { id: toolId } });

    if (!tool) {
      return res.status(404).json({ error: 'Tool not found' });
    }

    return res.json(tool);
  },
  PUT: async (req, res) => {
    const { orgContext } = req;
    const { id: toolId } = req.query;
    const tool = await req.db.organization_tools.findFirst({ where: { id: toolId }, select: { id: true, sub_organizationId: true } });

    if (!tool) {
      return res.status(404).json({ error: 'Tool not found' });
    }

    const { name, toolType, toolUrl, toolDescription, icon } = req.body;

    if (name !== undefined && !name.trim()) {
      return res.status(400).json({ error: 'Tool name cannot be empty' });
    }

    if (name !== undefined) {
      const other = await req.db.organization_tools.findFirst({
        where: { name: name.trim(), sub_organizationId: tool.sub_organizationId, NOT: { id: toolId } },
        select: { isActive: true }
      });
      if (other) return res.status(409).json({ error: other.isActive ? TAKEN : nameOfDeleted('tool') });
    }

    try {
      const updated = await req.db.organization_tools.update({
        where: { id: toolId },
        data: {
          name: name?.trim(),
          toolType,
          toolUrl,
          toolDescription,
          icon,
          updatedBy: orgContext.userId
        }
      });
      return res.json(updated);
    } catch (error) {
      if (error.code === 'P2002') {
        return res.status(409).json({ error: TAKEN });
      }
      logFailure('Error updating organization tool:', error, req);
      return res.status(500).json({ error: 'Failed to update organization tool' });
    }
  },
  DELETE: async (req, res) => {
    const { orgContext } = req;
    const { id: toolId } = req.query;
    const tool = await req.db.organization_tools.findFirst({ where: { id: toolId }, select: { id: true } });

    if (!tool) {
      return res.status(404).json({ error: 'Tool not found' });
    }

    await req.db.organization_tools.update({
      where: { id: toolId },
      data: {
        isActive: false,
        updatedBy: orgContext.userId
      }
    });
    return res.json({ message: 'Tool deleted successfully' });
  }
});
