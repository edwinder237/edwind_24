import React from "react";
import { useEffect } from 'react';
import { useRouter } from 'next/router';

// project imports
import Layout from "layout";
import Page from "components/Page";
import Loader from 'components/Loader';
import CouldNotLoad from 'components/CouldNotLoad';
import CoursesTable from "./course-tabble";

import { useDispatch } from "store";
import { openDrawer } from 'store/reducers/menu';
import { useCoursesOnOpen } from 'store/api/courseApi';

// ==============================|| APPLICATION - COURSES ||============================== //

function CourseDetailsPage() {
  const router = useRouter();
  const dispatch = useDispatch();

  const { loading, failed, askAgain } = useCoursesOnOpen();


  useEffect(() => {
    // hide left drawer when email app opens
    dispatch(openDrawer(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (loading) return <Loader />;

  if (failed) return <CouldNotLoad what="The courses" onRetry={askAgain} onBack={() => router.back()} />;


  return (
    <Page title="Course Listing">
      <CoursesTable/>
    </Page>
  );
}

CourseDetailsPage.getLayout = function getLayout(page) {
  return <Layout>{page}</Layout>;
};

export default CourseDetailsPage;
