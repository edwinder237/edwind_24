import React from "react";
import { useEffect } from 'react';

// project imports
import Layout from "layout";
import Page from "components/Page";
import Loader from 'components/Loader';
import CoursesTable from "./course-tabble";

import { useDispatch } from "store";
import { openDrawer } from 'store/reducers/menu';
import { useCoursesOnOpen } from 'store/api/courseApi';

// ==============================|| APPLICATION - COURSES ||============================== //

function CourseDetailsPage() {
const dispatch = useDispatch();

  const { loading } = useCoursesOnOpen();


  useEffect(() => {
    // hide left drawer when email app opens
    dispatch(openDrawer(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (loading) return <Loader />;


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
