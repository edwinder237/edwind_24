import prisma from '../../../lib/prisma';
import { createHandler } from '../../../lib/api/createHandler';
import { subOrgIdsOf, readId, requireModule } from '../../../lib/learning/ownLearning';

export default createHandler({
  scope: 'org',
  POST: async (req, res) => {
    const { moduleId } = req.body || {};

    if (!moduleId) {
      return res.status(400).json({ error: 'Missing required field: moduleId' });
    }

    // The module must be in one of the organisation's own courses
    const parsedModuleId = readId(moduleId, 'module');
    await requireModule(prisma, subOrgIdsOf(req.orgContext), parsedModuleId);

    // Clear the duration override by setting it to null
    const updatedModule = await prisma.modules.update({
      where: {
        id: parsedModuleId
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
