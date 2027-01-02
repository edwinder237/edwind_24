import { createHandler } from '../../../lib/api/createHandler';

export default createHandler({
  scope: 'org',
  GET: async (req, res) => {
    // Fetch active participant roles scoped to user's accessible sub-organizations
    const participantRoles = await req.db.sub_organization_participant_role.findMany({
      where: {
        isActive: true
      },
      select: {
        id: true,
        title: true,
        description: true,
        sub_organizationId: true
      },
      orderBy: {
        title: 'asc'
      }
    });

    return res.status(200).json(participantRoles);
  }
});
