import prisma from '../../../lib/prisma';
import { createHandler } from '../../../lib/api/createHandler';
import { subOrgIdsOf, readId, requireModule } from '../../../lib/learning/ownLearning';

const VALID_LEVELS = ['Beginner', 'Intermediate', 'Advanced'];

export default createHandler({
  scope: 'org',
  PUT: async (req, res) => {
    const { moduleId, level } = req.body || {};

    if (!moduleId) {
      return res.status(400).json({ message: 'Module ID is required' });
    }

    if (!level) {
      return res.status(400).json({ message: 'Level is required' });
    }

    // Validate level value
    if (!VALID_LEVELS.includes(level)) {
      return res.status(400).json({
        message: 'Invalid level. Must be one of: Beginner, Intermediate, Advanced'
      });
    }

    // The module must be in one of the organisation's own courses
    const parsedModuleId = readId(moduleId, 'module');
    await requireModule(prisma, subOrgIdsOf(req.orgContext), parsedModuleId);

    // Update the module level
    const updatedModule = await prisma.modules.update({
      where: { id: parsedModuleId },
      data: {
        level: level,
        lastUpdated: new Date()
      },
      include: {
        activities: {
          orderBy: { ActivityOrder: 'asc' }
        }
      }
    });

    res.status(200).json({
      success: true,
      message: `Module level updated to ${level}`,
      module: updatedModule
    });
  }
});
