-- The made-up data of the timing check: 300 organizations and about 800,000 attendances, so that a question that walks
-- too much takes time. Organization 1 is a big customer with 300 projects; the others have 10 each.
-- Every number follows from its parent's: session 7 of project 100001 is 1000000 + 1 * 1000 + 7.

CREATE TEMP TABLE o AS SELECT generate_series(1, 300) AS o;
CREATE TEMP TABLE p AS SELECT n, CASE WHEN n = 1 OR n > 3000 THEN 1 ELSE 1 + (n - 1) % 300 END AS o FROM generate_series(1, 3290) AS n;

-- Organizations, and a person who signs in for each
INSERT INTO organizations (id, title, "createdBy", updatedby, published) SELECT 'org-' || o, 'Organization ' || o, 'x', 'x', false FROM o;
INSERT INTO sub_organizations (id, title, "organizationId", "createdBy", updatedby) SELECT 50000 + o, 'Part ' || o, 'org-' || o, 'x', 'x' FROM o;
INSERT INTO users (id, workos_user_id, email, name, "sub_organizationId", password, "firstName", "lastName", info) SELECT 'user-' || o, 'user-' || o, 'u' || o || '@example.test', 'U', 50000 + o, '', 'U', 'V', '{}' FROM o;
INSERT INTO sub_organization_participant_role (id, title, "sub_organizationId", "createdBy", "updatedAt", "isActive") SELECT 50000 + o, 'Role', 50000 + o, 'x', now(), true FROM o;

-- For each: 20 courses of 6 modules with 3 activities, 2 curriculums with a plan of 10 days, 8 instructors, 3 clients
INSERT INTO courses (id, cuid, "createdBy", title, "sub_organizationId") SELECT 100000 + o * 20 + c, 'course-' || o || '-' || c, 'x', 'Course ' || c, 50000 + o FROM o, generate_series(0, 19) c;
INSERT INTO modules (id, "courseId", title, published, "lastUpdated", "moduleOrder") SELECT 1000000 + (o * 20 + c) * 6 + m, 100000 + o * 20 + c, 'Module', true, now(), m FROM o, generate_series(0, 19) c, generate_series(0, 5) m;
INSERT INTO activities (id, "moduleId", title, published, duration, "ActivityOrder") SELECT 1000000 + ((o * 20 + c) * 6 + m) * 3 + a, 1000000 + (o * 20 + c) * 6 + m, 'Activity', true, 15, a FROM o, generate_series(0, 19) c, generate_series(0, 5) m, generate_series(0, 2) a;
INSERT INTO course_assessments (id, "courseId", title, "createdBy", "updatedAt") SELECT 1000000 + (o * 20 + c) * 2 + a, 100000 + o * 20 + c, 'Test ' || a, 'x', now() FROM o, generate_series(0, 19) c, generate_series(0, 1) a;
INSERT INTO course_participant_roles ("courseId", "roleId", "updatedAt") SELECT 100000 + o * 20 + c, 50000 + o, now() FROM o, generate_series(0, 19) c;
INSERT INTO course_checklist_items (id, "courseId", title, "updatedAt") SELECT 1000000 + (o * 20 + c) * 2 + a, 100000 + o * 20 + c, 'Item', now() FROM o, generate_series(0, 19) c, generate_series(0, 1) a;
INSERT INTO curriculums (id, cuid, "sub_organizationId", title) SELECT 100000 + o * 2 + c, 'curriculum-' || o || '-' || c, 50000 + o, 'Curriculum' FROM o, generate_series(0, 1) c;
INSERT INTO curriculum_courses ("curriculumId", "courseId") SELECT 100000 + o * 2 + c % 2, 100000 + o * 20 + c FROM o, generate_series(0, 19) c;
INSERT INTO "supportActivities" (id, title, "curriculumId", "updatedAt") SELECT 100000 + o * 2 + c, 'Support', 100000 + o * 2 + c, now() FROM o, generate_series(0, 1) c;
INSERT INTO training_plans (id, "createdBy", "curriculumId", title, "updatedAt") SELECT 100000 + o * 2 + c, 'x', 100000 + o * 2 + c, 'Plan', now() FROM o, generate_series(0, 1) c;
INSERT INTO training_plan_days (id, "trainingPlanId", "dayNumber", "updatedAt") SELECT 1000000 + (o * 2 + c) * 10 + d, 100000 + o * 2 + c, d + 1, now() FROM o, generate_series(0, 1) c, generate_series(0, 9) d;
INSERT INTO training_plan_modules ("trainingPlanDayId", "moduleOrder", "updatedAt", "moduleId") SELECT 1000000 + (o * 2 + c) * 10 + d, m + 1, now(), 1000000 + (o * 20 + d * 2 + c) * 6 + m FROM o, generate_series(0, 1) c, generate_series(0, 9) d, generate_series(0, 5) m;
INSERT INTO instructors (id, "firstName", "lastName", email, "createdBy", "updatedAt", "sub_organizationId") SELECT 100000 + o * 8 + i, 'I', 'J' || i, 'i' || o || '-' || i || '@example.test', 'x', now(), 50000 + o FROM o, generate_series(0, 7) i;
INSERT INTO training_recipients (id, name, "createdBy", "updatedAt", "sub_organizationId") SELECT 100000 + o * 3 + i, 'Client', 'x', now(), 50000 + o FROM o, generate_series(0, 2) i;
INSERT INTO rooms (id, name, "createdBy", "updatedAt", "trainingRecipientId") SELECT 100000 + o * 3 + i, 'Room', 'x', now(), 100000 + o * 3 + i FROM o, generate_series(0, 2) i;
INSERT INTO topics (id, title, "createdBy", "updatedAt", "sub_organizationId") SELECT 100000 + o * 3 + i, 'Topic ' || i, 'x', now(), 50000 + o FROM o, generate_series(0, 2) i;
INSERT INTO email_logs ("recipientEmail", "sub_organizationId", "emailType", subject) SELECT 'x@example.test', 50000 + o, 'x', 'S' FROM o, generate_series(1, 200);

-- Projects, with what each is made of
INSERT INTO projects (id, cuid, "sub_organizationId", "CreatedBy", title, "projectStatus", "trainingRecipientId") SELECT 100000 + n, 'project-' || n, 50000 + o, 'user-' || o, 'Project ' || n, 'ongoing', 100000 + o * 3 + n % 3 FROM p;
INSERT INTO project_settings ("projectId", "createdBy", "updatedAt") SELECT 100000 + n, 'x', now() FROM p;
INSERT INTO project_curriculums ("projectId", "curriculumId") SELECT 100000 + n, 100000 + o * 2 + c FROM p, generate_series(0, 1) c;
INSERT INTO project_instructors ("projectId", "instructorId") SELECT 100000 + n, 100000 + o * 8 + i FROM p, generate_series(0, 1) i;
INSERT INTO project_topics ("projectId", "topicId", "updatedAt") SELECT 100000 + n, 100000 + o * 3, now() FROM p;
INSERT INTO groups (id, "groupName", "projectId", "chipColor") SELECT 100000 + n * 10 + g, 'Group ' || g, 100000 + n, '#111111' FROM p, generate_series(0, 3) g;
INSERT INTO group_curriculums ("groupId", "curriculumId", "updatedAt") SELECT 100000 + n * 10 + g, 100000 + o * 2, now() FROM p, generate_series(0, 3) g;

-- 50 people in each project, 400 in the first one; one of twenty left it
CREATE TEMP TABLE e AS SELECT n, o, i, n * 1000 + i AS id FROM p, generate_series(1, 400) i WHERE i <= CASE WHEN n = 1 THEN 400 ELSE 50 END;
INSERT INTO participants (id, "firstName", "lastName", email, sub_organization, "profilePrefs", credentials, "roleId", "trainingRecipientId") SELECT 'person-' || id, 'A', 'B' || id, 'x' || id || '@example.test', 50000 + o, '{}', '{}', 50000 + o, 100000 + o * 3 FROM e;
INSERT INTO project_participants (id, "projectId", "participantId", status, "trainingRecipientId") SELECT 1000000 + id, 100000 + n, 'person-' || id, CASE WHEN i % 20 = 0 THEN 'removed' ELSE 'active' END, 100000 + o * 3 + n % 3 FROM e;
INSERT INTO group_participants ("groupId", "participantId") SELECT 100000 + n * 10 + i % 4, 1000000 + id FROM e;
INSERT INTO "toolAccesses" (tool, "participantId", "updatedAt") SELECT 'Tool', 'person-' || id, now() FROM e;
INSERT INTO courses_enrollee_progress ("courseId", "enrolleeId") SELECT 100000 + o * 20 + c, 1000000 + id FROM e, generate_series(0, 4) c;
INSERT INTO participant_assessment_scores ("participantId", "courseAssessmentId", "scoreEarned", "scoreMaximum", "scorePercentage", "assessmentDate", "createdBy", "updatedAt") SELECT 1000000 + id, 1000000 + (o * 20 + c) * 2 + a, 8, 10, 80, now(), 'x', now() FROM e, generate_series(0, 2) c, generate_series(0, 1) a;

-- 25 sessions in each project, 300 in the first one; a fifth of the people in each
CREATE TEMP TABLE s AS SELECT n, o, i, n * 1000 + i AS id FROM p, generate_series(1, 300) i WHERE i <= CASE WHEN n = 1 THEN 300 ELSE 25 END;
INSERT INTO events (id, title, "projectId", "courseId", "roomId", "eventType", start, "end", "allDay") SELECT 1000000 + id, 'Session', 100000 + n, 100000 + o * 20 + i % 20, 100000 + o * 3 + n % 3, 'course', now() + id * interval '1 minute', now() + id * interval '1 minute', false FROM s;
INSERT INTO event_groups ("eventsId", "groupId") SELECT 1000000 + id, 100000 + n * 10 + i % 4 FROM s;
INSERT INTO event_instructors ("eventId", "instructorId", "updatedAt") SELECT 1000000 + id, 100000 + o * 8 + i % 8, now() FROM s;
INSERT INTO event_module_progress ("eventId", "moduleId", "updatedAt", completed, "completedAt") SELECT 1000000 + id, 1000000 + (o * 20 + i % 20) * 6 + m, now(), true, now() FROM s, generate_series(0, 2) m;
INSERT INTO event_attendees ("eventsId", "enrolleeId") SELECT 1000000 + s.id, 1000000 + e.id FROM s JOIN e ON e.n = s.n AND e.i % 5 = s.i % 5;
