import { id } from '../../../lib/api/accepts.js';
import { createHandler } from '../../../lib/api/createHandler';
import { NotFoundError } from '../../../lib/errors/index.js';

export default createHandler({
  scope: 'org',
  accepts: { POST: { body: { projectId: id('The project\'s number') } } },
  POST: async (req, res) => {
    const { projectId } = req.body;

    // Get all curriculums for this project: the organisation's own project only
    const project = await req.db.projects.findUnique({
      where: { id: projectId },
      select: {
        project_curriculums: {
          select: {
            curriculum: {
              select: {
                id: true,
                title: true
              }
            }
          }
        }
      }
    });

    if (!project) throw new NotFoundError('Project not found');

    // Get all support activities for all curriculums in this project
    const curriculumIds = project.project_curriculums.map(pc => pc.curriculum.id);

    if (curriculumIds.length === 0) {
      return res.status(200).json({
        success: true,
        supportActivities: []
      });
    }

    const supportActivities = await req.db.supportActivities.findMany({
      where: {
        curriculumId: {
          in: curriculumIds
        },
        isActive: true
      },
      include: {
        curriculum: {
          select: {
            id: true,
            title: true
          }
        }
      },
      orderBy: [
        { activityType: 'asc' },
        { title: 'asc' }
      ]
    });

    res.status(200).json({
      success: true,
      supportActivities
    });
  }
});
