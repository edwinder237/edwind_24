import prisma from "../../../lib/prisma";
import { createHandler } from '../../../lib/api/createHandler';
import { requireProject } from '../../../lib/api/orgGuards.js';
import { readSubOrganizationIds } from '../../../lib/prisma/tenancy.js';
import { projectAnswer } from '../../../lib/projects/projectAnswer.js';
import { ValidationError } from '../../../lib/errors/index.js';
import { logFailure } from '../../../lib/errors/errorLog.js';

export default createHandler({
  scope: 'org',
  POST: async (req, res) => {
    const { projectId } = req.body;

    if (!projectId) {
      throw new ValidationError('Project ID is required');
    }

    // The project must be the caller's organization's
    const { id } = await requireProject(req, projectId, { select: { id: true } });
    const ids = readSubOrganizationIds(req.orgContext);
    const own = { sub_organizationId: { in: ids } };

    try {
    // Single optimized query to get all agenda-related data
    const agenda = await prisma.projects.findUnique({
      where: { id },
      select: {
        id: true,
        title: true,
        projectStatus: true,
        startDate: true,
        endDate: true,
        trainingRecipientId: true,
        
        // Events with all necessary relations for agenda view
        events: {
          select: {
            id: true,
            title: true,
            description: true,
            eventType: true,
            projectId: true,
            courseId: true,
            supportActivityId: true,
            start: true,
            end: true,
            allDay: true,
            color: true,
            textColor: true,
            backgroundColor: true,
            borderColor: true,
            editable: true,
            eventStatus: true,
            extendedProps: true,
            timezone: true,
            deliveryMode: true,
            meetingLink: true,

            // Course information for each event
            course: {
              select: {
                id: true,
                title: true,
                summary: true,
                duration: true,
                level: true,
                courseCategory: true,
                backgroundImg: true,
                code: true,
                version: true,
                sub_organizationId: true,
                
                // Modules and activities for course content
                modules: {
                  select: {
                    id: true,
                    title: true,
                    summary: true,
                    duration: true,
                    moduleOrder: true,
                    level: true,
                    moduleStatus: true,
                    backgroundImg: true,
                    
                    activities: {
                      select: {
                        id: true,
                        title: true,
                        summary: true,
                        duration: true,
                        activityType: true,
                        activityCategory: true,
                        activityStatus: true,
                        ActivityOrder: true,
                        backgroundImg: true,
                        contentUrl: true
                      },
                      orderBy: {
                        ActivityOrder: 'asc'
                      }
                    }
                  },
                  orderBy: {
                    moduleOrder: 'asc'
                  }
                },
                
                // Course participant roles for role-based filtering
                course_participant_roles: {
                  where: { role: own },
                  select: {
                    id: true,
                    isRequired: true,
                    role: {
                      select: {
                        id: true,
                        title: true,
                        description: true,
                        sub_organizationId: true
                      }
                    }
                  }
                }
              }
            },
            
            // Support activity information
            supportActivity: {
              select: {
                id: true,
                title: true,
                description: true,
                activityType: true,
                duration: true,
                curriculum: { select: { sub_organizationId: true } }
              }
            },
            
            // Event attendees with participant details
            event_attendees: {
              select: {
                id: true,
                enrolleeId: true,
                attendance_status: true,
                attendanceType: true,

                enrollee: {
                  select: {
                    id: true,
                    participantId: true,
                    status: true,
                    
                    participant: {
                      select: {
                        id: true,
                        firstName: true,
                        lastName: true,
                        email: true,
                        participantStatus: true,
                        participantType: true,
                        profileImg: true,
                        sub_organization: true,
                        tag: true,

                        role: {
                          select: {
                            id: true,
                            title: true,
                            description: true,
                            sub_organizationId: true
                          }
                        },

                        training_recipient: {
                          select: {
                            id: true,
                            name: true,
                            sub_organizationId: true
                          }
                        }
                      }
                    }
                  }
                }
              },
              where: {
                enrollee: {
                  status: {
                    not: 'removed'
                  }
                }
              }
            },

            // Event groups with participant details
            event_groups: {
              where: { groups: { project: own } },
              select: {
                id: true,
                groupId: true,

                groups: {
                  select: {
                    id: true,
                    groupName: true,
                    chipColor: true,
                    
                    participants: {
                      select: {
                        id: true,
                        
                        participant: {
                          select: {
                            id: true,
                            participantId: true,
                            status: true,
                            
                            participant: {
                              select: {
                                id: true,
                                firstName: true,
                                lastName: true,
                                email: true,
                                participantStatus: true,
                                participantType: true,
                                profileImg: true,
                                sub_organization: true,
                                tag: true,

                                role: {
                                  select: {
                                    id: true,
                                    title: true,
                                    description: true,
                                    sub_organizationId: true
                                  }
                                },

                                training_recipient: {
                                  select: {
                                    id: true,
                                    name: true,
                                    sub_organizationId: true
                                  }
                                }
                              }
                            }
                          }
                        }
                      },
                      where: {
                        participant: {
                          status: {
                            not: 'removed'
                          }
                        }
                      }
                    }
                  }
                }
              }
            },

            // Event instructors
            event_instructors: {
              select: {
                id: true,
                role: true,

                instructor: {
                  select: {
                    id: true,
                    firstName: true,
                    lastName: true,
                    email: true,
                    phone: true,
                    instructorType: true,
                    status: true,
                    profileImage: true,
                    expertise: true,
                    sub_organizationId: true
                  }
                }
              }
            },

            // Room assignment
            roomId: true,
            room: {
              select: {
                id: true,
                name: true,
                location: true,
                capacity: true,
                type: true,
                roomType: true,
                status: true,
                training_recipient: { select: { sub_organizationId: true } }
              }
            }
          },
          where: {
            deletedAt: null
          },
          orderBy: {
            start: 'asc'
          }
        },

        // Groups data for agenda operations
        groups: {
          select: {
            id: true,
            projectId: true,
            groupName: true,
            chipColor: true,

            participants: {
              select: {
                id: true,

                participant: {
                  select: {
                    id: true,
                    participantId: true,
                    status: true,

                    participant: {
                      select: {
                        id: true,
                        firstName: true,
                        lastName: true,
                        email: true,
                        participantStatus: true,
                        participantType: true,
                        profileImg: true,
                        sub_organization: true,
                        tag: true,

                        role: {
                          select: {
                            id: true,
                            title: true,
                            description: true,
                            sub_organizationId: true
                          }
                        },

                        training_recipient: {
                          select: {
                            id: true,
                            name: true,
                            sub_organizationId: true
                          }
                        }
                      }
                    }
                  }
                }
              },
              where: {
                participant: {
                  status: {
                    not: 'removed'
                  }
                }
              }
            },

            group_curriculums: {
              where: { curriculum: own },
              select: {
                id: true,
                curriculumId: true,
                isActive: true,
                assignedAt: true,
                assignedBy: true,

                curriculum: {
                  select: {
                    id: true,
                    title: true,
                    description: true,
                    curriculum_courses: {
                      where: { course: own },
                      select: {
                        id: true,
                        courseId: true,
                        course: {
                          select: {
                            id: true,
                            title: true,
                            sub_organizationId: true
                          }
                        }
                      }
                    },
                    sub_organizationId: true
                  }
                }
              }
            }
          }
        },
        
        // Project participants for agenda operations
        participants: {
          select: {
            id: true,
            participantId: true,
            status: true,
            
            participant: {
              select: {
                id: true,
                firstName: true,
                lastName: true,
                email: true,
                participantStatus: true,
                participantType: true,
                profileImg: true,
                sub_organization: true,
                tag: true,

                role: {
                  select: {
                    id: true,
                    title: true,
                    description: true,
                    sub_organizationId: true
                  }
                },

                training_recipient: {
                  select: {
                    id: true,
                    name: true,
                    sub_organizationId: true
                  }
                }
              }
            }
          },
          where: {
            status: {
              not: 'removed'
            }
          }
        },

        // Project curriculums for context
        project_curriculums: {
          where: { curriculum: own },
          select: {
            id: true,
            
            curriculum: {
              select: {
                id: true,
                title: true,
                description: true,
                sub_organizationId: true,
                
                curriculum_courses: {
                
                  where: { course: own },
                  select: {
                    id: true,

                    course: {
                      select: {
                        id: true,
                        title: true,
                        summary: true,
                        courseCategory: true,
                        duration: true,
                        level: true,
                        backgroundImg: true,
                        version: true,
                        sub_organizationId: true,

                        // Course participant roles for scheduling stats
                        course_participant_roles: {
                          where: { role: own },
                          select: {
                            id: true,
                            isRequired: true,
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
                    }
                  }
                }
              }
            }
          }
        },
        
        // Project instructors
        project_instructors: {
          select: {
            id: true,
            instructorType: true,
            
            instructor: {
              select: {
                id: true,
                firstName: true,
                lastName: true,
                email: true,
                phone: true,
                instructorType: true,
                status: true,
                profileImage: true,
                expertise: true,
                sub_organizationId: true
              }
            }
          }
        }
      }
    });

    if (!agenda) {
      return res.status(404).json({ error: 'Project not found' });
    }
    const agendaData = projectAnswer(agenda, ids);

    // Fetch available rooms based on project's training recipient
    let availableRooms = [];
    if (agendaData.trainingRecipientId) {
      availableRooms = await prisma.rooms.findMany({
        where: {
          trainingRecipientId: agendaData.trainingRecipientId,
          training_recipient: own,
          isActive: true
        },
        select: {
          id: true,
          name: true,
          location: true,
          capacity: true,
          type: true,
          roomType: true,
          status: true
        },
        orderBy: {
          name: 'asc'
        }
      });
    }

    // Calculate additional metrics that might be useful for agenda
    const metrics = {
      totalEvents: agendaData.events.length,
      totalParticipants: agendaData.participants.length,
      totalGroups: agendaData.groups.length,
      totalInstructors: agendaData.project_instructors.length,
      eventsThisWeek: agendaData.events.filter(event => {
        const eventDate = new Date(event.start);
        const now = new Date();
        const weekStart = new Date(now.setDate(now.getDate() - now.getDay()));
        const weekEnd = new Date(now.setDate(now.getDate() - now.getDay() + 6));
        return eventDate >= weekStart && eventDate <= weekEnd;
      }).length,
      upcomingEvents: agendaData.events.filter(event => {
        const eventDate = new Date(event.start);
        const now = new Date();
        return eventDate > now;
      }).length,
      completedEvents: agendaData.events.filter(event => {
        const eventDate = new Date(event.end);
        const now = new Date();
        return eventDate < now;
      }).length
    };

    // Structure the response
    const response = {
      projectInfo: {
        id: agendaData.id,
        title: agendaData.title,
        projectStatus: agendaData.projectStatus,
        startDate: agendaData.startDate,
        endDate: agendaData.endDate,
        trainingRecipientId: agendaData.trainingRecipientId
      },
      events: agendaData.events,
      groups: agendaData.groups,
      participants: agendaData.participants,
      curriculums: agendaData.project_curriculums,
      instructors: agendaData.project_instructors,
      rooms: availableRooms,
      metrics: metrics,
      timestamp: new Date().toISOString()
    };

    res.status(200).json({
      success: true,
      data: response
    });

    } catch (error) {
      logFailure('Error fetching project agenda:', error, req);
      res.status(500).json({
        error: 'Failed to fetch project agenda'
      });
    }
  }
});
