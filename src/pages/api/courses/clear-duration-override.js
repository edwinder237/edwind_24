import prisma from '../../../lib/prisma';
import { createHandler } from '../../../lib/api/createHandler';
import { id } from '../../../lib/api/accepts.js';
import { subOrgIdsOf, requireModule } from '../../../lib/learning/ownLearning';

export default createHandler({
  scope: 'org',
  accepts: { POST: { body: { moduleId: id('The module\'s number') } } },
  POST: async (req, res) => {
    const { moduleId } = req.body;

    // The module must be in one of the organisation's own courses
    await requireModule(prisma, subOrgIdsOf(req.orgContext), moduleId);

    // Clear the duration override by setting it to null
    const updatedModule = await prisma.modules.update({
      where: {
        id: moduleId
      },
      data: {
        duration: null,
        customDuration: null
      }
    });

    res.status(200).json({
      success: true,
      message: "Duration override cleared successfully",
      module: updatedModule
    });
  }
});
