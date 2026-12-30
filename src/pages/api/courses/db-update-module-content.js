import { createHandler } from '../../../lib/api/createHandler';
import prisma from '../../../lib/prisma';
import { ValidationError } from '../../../lib/errors/index.js';
import { subOrgIdsOf, readId, requireModule } from '../../../lib/learning/ownLearning';

export default createHandler({
  scope: 'org',
  POST: async (req, res) => {
    const { editedJSON, selectedModuleId } = req.body || {};

    // The editor saves its content as one object
    if (!editedJSON || typeof editedJSON !== 'object' || Array.isArray(editedJSON)) {
      throw new ValidationError('Invalid content');
    }

    // The module must be in one of the organisation's own courses
    const moduleId = readId(selectedModuleId, 'module');
    await requireModule(prisma, subOrgIdsOf(req.orgContext), moduleId);

    await prisma.modules.update({
      where: {
        id: moduleId,
      },
      data: {
        JSONContent: editedJSON,
      },
    });

    res.status(200).json("JSON Content updated and saved to database");
  }
});
