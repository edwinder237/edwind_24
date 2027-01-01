import React from "react";
import { useEffect } from 'react';
import { useRouter } from "next/router";
import { CourseDetailsPage as CourseDetailsComponent } from "sections/apps/courses";

// project imports
import Layout from "layout";
import Page from "components/Page";
import Loader from 'components/Loader';
import CouldNotLoad from 'components/CouldNotLoad';

import { useDispatch } from "store";
import { openDrawer } from 'store/reducers/menu';
import { useCoursesOnOpen } from 'store/api/courseApi';

// ==============================|| APPLICATION - COURSES ||============================== //

function CourseDetailsPage() {
  const router = useRouter();
  const { id } = router.query;
const dispatch = useDispatch();

  const { loading, failed, askAgain } = useCoursesOnOpen();


  useEffect(() => {
    // hide left drawer when email app opens
    dispatch(openDrawer(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);


  if (loading) return <Loader />;

  if (failed) return <CouldNotLoad what="The course" onRetry={askAgain} onBack={() => router.push('/courses')} />;


  return (
    <Page title="Course Details">
      <CourseDetailsComponent courseId={id} />
    </Page>
  );
}

CourseDetailsPage.getLayout = function getLayout(page) {
  return <Layout>{page}</Layout>;
};

export default CourseDetailsPage;
