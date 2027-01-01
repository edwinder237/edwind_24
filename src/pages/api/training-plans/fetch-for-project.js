import { createHandler } from '../../../lib/api/createHandler';
import { requireProject } from '../../../lib/api/orgGuards.js';
import { isOwnPlan } from '../../../lib/learning/ownLearning';

export default createHandler({
  scope: 'org',
  GET: async (req, res) => {
    const { projectId } = req.query;

    if (!projectId) {
      return res.status(400).json({
        success: false,
        message: 'Project ID is required'
      });
    }

    // Training plans of the project or its curriculums. Of their days only how many, and how many parts each has
    const readablePlans = {
      where: { status: { in: ['active', 'draft'] } },
      include: {
        project: { select: { id: true } },
        curriculum: { select: { title: true } },
        days: { select: { _count: { select: { modules: true } } } }
      }
    };
    const project = await requireProject(req, projectId, {
      select: {
        project_curriculums: { select: { curriculum: { select: { title: true, training_plans: readablePlans } } } },
        training_plans: readablePlans
      }
    });

    // Collect all unique training plans
    const trainingPlansMap = new Map();

    // Add training plans directly associated with the project
    project.training_plans.forEach(plan => {
      trainingPlansMap.set(plan.id, {
        ...plan,
        source: 'project',
        curriculumTitle: plan.curriculum?.title || 'Direct Project Plan'
      });
    });

    // Add training plans from project curriculums
    project.project_curriculums.forEach(pc => {
      pc.curriculum.training_plans.filter(isOwnPlan).forEach(plan => {
        if (!trainingPlansMap.has(plan.id)) {
          trainingPlansMap.set(plan.id, {
            ...plan,
            source: 'curriculum',
            curriculumTitle: pc.curriculum.title
          });
        }
      });
    });

    const trainingPlans = Array.from(trainingPlansMap.values());

    // Calculate summary stats for each training plan
    const trainingPlansWithStats = trainingPlans.map(plan => {
      const totalItems = plan.days.reduce((total, day) => total + day._count.modules, 0);
      const totalDays = plan.days.length;

      return {
        id: plan.id,
        title: plan.title,
        description: plan.description,
        status: plan.status,
        totalDays: plan.totalDays,
        actualDays: totalDays,
        totalItems,
        curriculumTitle: plan.curriculumTitle,
        source: plan.source,
        createdAt: plan.createdAt,
        updatedAt: plan.updatedAt
      };
    });

    return res.status(200).json({
      success: true,
      trainingPlans: trainingPlansWithStats,
      count: trainingPlansWithStats.length
    });
  }
});
