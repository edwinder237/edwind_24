import prisma from "../../../lib/prisma";
import { createHandler } from '../../../lib/api/createHandler';
import { toId } from '../../../lib/calendar/eventLinks.js';
import { subOrgIdsOf, readId, requireModule } from '../../../lib/learning/ownLearning';

export default createHandler({
  scope: 'org',
  PUT: async (req, res) => {
    const { moduleId, customDuration } = req.body || {};

    if (!moduleId) {
      return res.status(400).json({ message: 'Module ID is required' });
    }

    // The module must be in one of the organisation's own courses
    const parsedModuleId = readId(moduleId, 'module');
    await requireModule(prisma, subOrgIdsOf(req.orgContext), parsedModuleId);

    // If customDuration is null or undefined, we're resetting to calculated duration
    const resetting = customDuration === null || customDuration === undefined;
    const minutes = resetting ? null : toId(customDuration);
    if (!resetting && minutes === null) {
      return res.status(400).json({ message: 'Invalid duration' });
    }
    const updateData = { customDuration: minutes };

    // Update the module in the database
    const updatedModule = await prisma.modules.update({
      where: { id: parsedModuleId },
      data: updateData
    });

    res.status(200).json({
      success: true,
      message: customDuration !== null && customDuration !== undefined
        ? 'Module duration updated successfully'
        : 'Module duration reset to calculated value',
      module: updatedModule
    });
  }
});
