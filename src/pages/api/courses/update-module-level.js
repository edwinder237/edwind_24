import prisma from '../../../lib/prisma';
import { createHandler } from '../../../lib/api/createHandler';
import { id, oneOf } from '../../../lib/api/accepts.js';
import { subOrgIdsOf, requireModule } from '../../../lib/learning/ownLearning';

export default createHandler({
  scope: 'org',
  accepts: {
    PUT: {
      body: {
        moduleId: id('The module\'s number'),
        level: oneOf('The level', ['Beginner', 'Intermediate', 'Advanced']),
      },
    },
  },
  PUT: async (req, res) => {
    const { moduleId, level } = req.body;

    // The module must be in one of the organisation's own courses
    await requireModule(prisma, subOrgIdsOf(req.orgContext), moduleId);

    // Update the module level
    const updatedModule = await prisma.modules.update({
      where: { id: moduleId },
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
