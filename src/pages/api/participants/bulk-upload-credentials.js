import { createHandler } from '../../../lib/api/createHandler';
import { anyRecord, id, listOf, readFields } from '../../../lib/api/accepts.js';
import { LOGINS_PER_REQUEST } from '../../../lib/participants/peoplePerRequest.js';
import { UPLOADED_LOGIN } from '../../../lib/participants/toolAccessScope.js';
import { NotFoundError } from '../../../lib/errors/index.js';

const sameLogin = ({ participantId, tool, username }) => JSON.stringify([participantId, tool, username]);

/**
 * POST /api/participants/bulk-upload-credentials: the tool logins of a file, for the people in a project.
 *
 * A row names a person by their email address, or else by their external ID, and a tool by its number. A row that is
 * wrong is said by its place in the list, and what is wrong by the name of the column: never what it holds, which can be
 * an access code. A login that is there already is skipped. All the others are saved in one step, so either all of them
 * are there or none.
 */
export default createHandler({
  scope: 'org',
  accepts: {
    POST: {
      body: {
        projectId: id('The project\'s number'),
        // Each row is read by itself below: what is wrong with one is said of that one, and the others are saved
        credentials: listOf('The list of logins', anyRecord('a row'), { max: LOGINS_PER_REQUEST, filled: true })
      }
    }
  },
  POST: async (req, res) => {
    const { projectId, credentials } = req.body;

    const project = await req.db.projects.findFirst({ where: { id: projectId }, select: { sub_organizationId: true } });
    if (!project) throw new NotFoundError('Project not found');

    const [tools, people] = await Promise.all([
      req.db.organization_tools.findMany({ where: { sub_organizationId: project.sub_organizationId, isActive: true } }),
      req.db.participants.findMany({
        where: { projects: { some: { projectId, status: 'active' } } },
        select: { id: true, email: true, externalId: true, toolAccesses: { where: { isActive: true }, select: { participantId: true, tool: true, username: true } } }
      })
    ]);
    const toolOf = new Map(tools.map((tool) => [tool.id, tool]));
    const byEmail = new Map(people.map((person) => [person.email.toLowerCase().trim(), person.id]));
    const byExternalId = new Map(people.filter(({ externalId }) => externalId?.trim()).map((person) => [person.externalId.trim(), person.id]));
    const known = new Set(people.flatMap(({ toolAccesses }) => toolAccesses).map(sameLogin));

    const logins = [];
    const skipped = [];
    const errors = [];
    for (const [index, sent] of credentials.entries()) {
      const row = index + 1;
      const { values, says } = readFields(UPLOADED_LOGIN, sent);
      if (says) {
        errors.push({ row, error: `${says}.` });
        continue;
      }
      const participantId = byEmail.get(values.email?.toLowerCase().trim()) ?? byExternalId.get(values.externalId?.trim());
      const tool = toolOf.get(values.toolId);
      if (!participantId || !tool) {
        errors.push({ row, error: participantId ? 'There is no tool with this toolId.' : 'Nobody in this project has this email or externalId.' });
        continue;
      }
      const login = {
        tool: tool.name,
        toolType: tool.toolType || tool.name.toLowerCase(),
        toolUrl: tool.toolUrl || null,
        toolDescription: tool.toolDescription || null,
        username: values.username,
        accessCode: values.accessCode,
        participantId,
        organizationToolId: tool.id,
        isActive: true,
        createdBy: 'csv-credential-upload',
        updatedBy: 'csv-credential-upload'
      };
      if (known.has(sameLogin(login))) {
        skipped.push({ row, tool: tool.name, reason: 'Tool access already exists for this participant' });
        continue;
      }
      known.add(sameLogin(login));
      logins.push(login);
    }

    if (logins.length > 0) await req.db.toolAccesses.createMany({ data: logins });

    return res.status(200).json({
      success: true,
      message: `Successfully processed ${logins.length} credentials`,
      data: {
        skipped,
        errors,
        summary: { total: credentials.length, created: logins.length, skipped: skipped.length, failed: errors.length }
      }
    });
  }
});
