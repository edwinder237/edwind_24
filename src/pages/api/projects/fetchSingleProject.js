/**
 * ============================================
 * POST /api/projects/fetchSingleProject
 * ============================================
 *
 * Returns comprehensive project data with all relations.
 * FIXED: Previously leaked project data across organizations.
 *
 * Body:
 * - id (required): Project ID to fetch
 *
 * Response:
 * {
 *   project: {...}
 * }
 */

import { createHandler } from '../../../lib/api/createHandler';
import { requireProject } from '../../../lib/api/orgGuards.js';
import { readSubOrganizationIds } from '../../../lib/prisma/tenancy.js';
import { projectAnswer } from '../../../lib/projects/projectAnswer.js';
import { attendeesStillIn, membersStillIn } from '../../../lib/projects/projectMembers.js';
import { ValidationError } from '../../../lib/errors/index.js';
import { logFailure } from '../../../lib/errors/errorLog.js';

export default createHandler({
  scope: 'org',
  POST: async (req, res) => {
    const { id } = req.body;

    if (!id) {
      throw new ValidationError('Project ID is required');
    }

    try {
      const ids = readSubOrganizationIds(req.orgContext);
      const own = { sub_organizationId: { in: ids } };

      // The project must be the caller's organization's
      const project = await requireProject(req, id, {
        include: {
          training_recipient: true,
          project_settings: true,  // Include project settings for dates
          project_instructors: {
            include: {
              instructor: true
            }
          },
          participants: {
            where: {
              status: {
                not: 'removed'
              }
            },
            include: {
              courses_enrollee_progress: true,
              participant: {
                include: {
                  training_recipient: true,
                  role: true // Include role from participants table
                }
              },
            },
          },
          groups: {
            include: {
              participants: {
                include: {
                  participant: {
                    include: {
                      participant: {
                        include: {
                          training_recipient: true,
                          role: true // Include role from participants table
                        }
                      }
                    }
                  }
                }
              }
            }
          },
          events: {
            include: {
              course: {
                include: {
                  modules: {
                    include: {
                      activities: {
                        orderBy: {
                          ActivityOrder: 'asc'
                        }
                      }
                    },
                    orderBy: {
                      moduleOrder: 'asc'
                    }
                  },
                  course_participant_roles: {
                    where: { role: own },
                    include: {
                      role: {
                        select: {
                          id: true,
                          title: true,
                          sub_organizationId: true
                        }
                      }
                    }
                  }
                }
              },
              event_attendees: {
                select: {
                  id: true,
                  eventsId: true,
                  enrolleeId: true,
                  attendance_status: true, // Include attendance status
                  enrollee: {
                    select: {
                      id: true,
                      participantId: true,
                      status: true,
                      participant: {
                        include: {
                          training_recipient: true,
                          role: true // Include role from participants table
                        }
                      },
                    },
                  },
                },
              },
              event_groups: {
                where: { groups: { project: own } },
                include: {
                  groups: {
                    include: {
                      participants: {
                        include: {
                          participant: {
                            include: {
                              participant: {
                                include: {
                                  training_recipient: true,
                                  role: true
                                }
                              }
                            }
                          }
                        }
                      },
                    },
                  },
                },
              },
            },
          },
          project_curriculums: {
            where: { curriculum: own },
            include: {
              curriculum: {
                include: {
                  curriculum_courses: {
                    where: { course: own },
                    include: {
                      course: {
                        include: {
                          modules: {
                            include: {
                              activities: {
                                select: {
                                  duration: true
                                }
                              }
                            }
                          }
                        }
                      }
                    }
                  }
                }
              }
            }
          },
        },
      });

      const shownGroup = (group) => ({ ...group, participants: membersStillIn(group.participants) });
      project.groups = project.groups.map(shownGroup);
      project.events = project.events.map((event) => ({
        ...event,
        event_attendees: attendeesStillIn(event.event_attendees),
        event_groups: event.event_groups.map((link) => ({ ...link, groups: shownGroup(link.groups) }))
      }));

      res.status(200).json({ project: projectAnswer(project, ids) });
    } catch (error) {
      logFailure('Error fetching single project:', error, req);
      throw error;
    }
  }
});
