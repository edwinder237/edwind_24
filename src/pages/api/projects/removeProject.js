import { createHandler } from '../../../lib/api/createHandler';
import { requireRecords } from '../../../lib/api/requestFields.js';

export default createHandler({
  scope: 'org',
  POST: async (req, res) => {
    const { projectCUID, projects } = req.body;

    const updatedProjects = requireRecords(projects, 'The list of projects').filter(
      (project) => project.id !== projectCUID
    );

    return res.status(200).json(updatedProjects);
  }
});
