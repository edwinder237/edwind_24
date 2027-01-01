import { createHandler } from '../../../lib/api/createHandler';
import prisma from '../../../lib/prisma';
import { anyRecord, id } from '../../../lib/api/accepts.js';
import { subOrgIdsOf, requireModule } from '../../../lib/learning/ownLearning';

export default createHandler({
  scope: 'org',
  accepts: {
    POST: {
      body: {
        selectedModuleId: id('The module\'s number'),
        editedJSON: anyRecord('The content'),
      },
    },
  },
  POST: async (req, res) => {
    const { editedJSON, selectedModuleId: moduleId } = req.body;

    // The module must be in one of the organisation's own courses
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
