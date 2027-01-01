import PropTypes from "prop-types";
import { useEffect, useState } from "react";
import { useRouter } from "next/router";

//REDUX
import { useDispatch, useSelector } from "store";
import { addProject, updateProject, getProjects } from "store/reducers/project";
import { setLoading, clearLoading } from "store/reducers/loading";
import { fetchUser } from "store/reducers/user";
import axios from "utils/axios";
import { refusalText } from "utils/refusalText";

// material-ui
import { useTheme } from "@mui/material/styles";
import {
  Alert,
  AlertTitle,
  Box,
  Button,
  Card,
  CardContent,
  Collapse,
  Divider,
  FormControl,
  FormControlLabel,
  Grid,
  FormHelperText,
  InputLabel,
  MenuItem,
  Paper,
  Select,
  Stack,
  Switch,
  TextField,
  Tooltip,
  Typography,
  Radio,
  RadioGroup,
  Stepper,
  Step,
  StepLabel,
  Fade
} from "@mui/material";
import { LocalizationProvider } from "@mui/x-date-pickers";
import { AdapterDateFns } from '@mui/x-date-pickers/AdapterDateFnsV2';

// third-party
import * as Yup from "yup";
import { useFormik, Form, FormikProvider } from "formik";
import { createId } from "@paralleldrive/cuid2";

// project imports
import MainCard from "components/MainCard";
import { UnsavedChangesDialog } from "components/Dialogs";
import AlertProjectDelete from "./AlertProjectDelete";
import Avatar from "components/@extended/Avatar";
import IconButton from "components/@extended/IconButton";
import { openSnackbar } from "store/reducers/snackbar";
import SimpleEditor from "components/SimpleEditor";
import Date_Picker from "./datePicker";
import TagsPicker from "./tagsPicker";
import TrainingRecipientPicker from "./TrainingRecipientPicker";
import InstructorPicker from "./InstructorPicker";
import GoogleMaps from "./google-map-autocomplete/GoogleMap";
import CurriculumPicker from "./CurriculumPicker";
import TimezoneSelect from "components/TimezoneSelect";
import { getTimezoneLabel } from "utils/timezone";
import { dayToSave } from "utils/days";
import { projectDatesProblem, readProjectDay } from "utils/projectDays";

// assets
import {
  DeleteFilled,
  InfoCircleOutlined,
  BookOutlined,
  SettingOutlined,
  CheckCircleOutlined,
  ArrowRightOutlined,
  ArrowLeftOutlined,
  BankOutlined,
  PlusOutlined,
  DownOutlined,
  UpOutlined
} from "@ant-design/icons";

// constant
const getInitialValues = (project) => {
  if (project) {
    // Editing existing project - populate with current values
    return {
      title: project.title || "",
      type: project.projectType || project.type || "",
      deliveryMethod: project.deliveryMethod || "",
      language: project.language || "English",
      tags: project.tags || "", // Topics
      description: project.summary || project.description || "",
      location: project.location || "",
      trainingRecipient: project.trainingRecipientId ? project.trainingRecipientId.toString() : "",
      instructor: project.instructorId ? project.instructorId.toString() : "",
      curriculum: project.curriculumId ? project.curriculumId.toString() : "",
      shared: project.published !== undefined ? project.published : project.sharing || true,
    };
  }
  
  // Creating new project - use empty values
  const newProject = {
    title: "",
    type: "",
    deliveryMethod: "In Person",
    language: "English",
    tags: "", // Topics
    description: "",
    location: "",
    trainingRecipient: "",
    instructor: "",
    curriculum: "",
    shared: false,
  };

  return newProject;
};

const projectTypes = [
  {
    value: "Onboarding",
    title: "Onboarding",
    description: "New employee orientation and training programs",
    icon: "👋",
    color: "#1976d2"
  },
  {
    value: "Continuous",
    title: "Continuous Learning",
    description: "Ongoing skill development and improvement programs",
    icon: "📈",
    color: "#388e3c"
  },
  {
    value: "Consultation",
    title: "Consultation",
    description: "Expert advisory and consulting sessions",
    icon: "💡",
    color: "#f57c00"
  },
  {
    value: "Event",
    title: "Event",
    description: "Workshops, seminars, and special training events",
    icon: "🎯",
    color: "#7b1fa2"
  },
  {
    value: "Presentation",
    title: "Presentation",
    description: "Training sessions focused on presentations and demos",
    icon: "📊",
    color: "#c2185b"
  },
  {
    value: "Certification",
    title: "Certification",
    description: "Programs leading to professional certifications",
    icon: "🏆",
    color: "#d32f2f"
  },
  {
    value: "Other",
    title: "Other",
    description: "Custom training programs and specialized content",
    icon: "⚙️",
    color: "#5d4037"
  }
];

// Keep legacy types array for compatibility
const types = projectTypes.map(type => type.value);

const deliveryMethods = [
  "In Person",
  "Remote",
  "Hybrid",
  "Self-Paced Online",
  "Blended Learning"
];

// Step configurations
const steps = [
  {
    label: 'Project',
    description: 'Choose your project type',
    icon: <BookOutlined />
  },
  {
    label: 'Recipient',
    description: 'Select or create training organization',
    icon: <InfoCircleOutlined />
  },
  {
    label: 'Info',
    description: 'Project details and curriculum',
    icon: <InfoCircleOutlined />
  },
  {
    label: 'Details',
    description: 'Description, topics, and language',
    icon: <BookOutlined />
  },
  {
    label: 'Dates',
    description: 'Project dates and timeline',
    icon: <SettingOutlined />
  },
  {
    label: 'Review',
    description: 'Final review and settings',
    icon: <CheckCircleOutlined />
  }
];
const DATES_STEP = steps.findIndex(({ label }) => label === 'Dates');

// ==============================|| PROJECT ADD / EDIT / DELETE ||============================== //

const AddProject = ({ project, onCancel, getStateChange, triggerCloseConfirmation, onCloseConfirmationHandled }) => {
  const theme = useTheme();
  const dispatch = useDispatch();
  const router = useRouter();
  const isCreating = !project;
  const today = new Date();
  const { isAdding } = useSelector((state) => state.projects);

  // Get logged-in user from Redux store
  const { user: currentUser } = useSelector((state) => state.user);

  // Fetch user on component mount if not already loaded
  useEffect(() => {
    if (!currentUser) {
      dispatch(fetchUser());
    }
  }, [dispatch, currentUser]);

  // Step management
  const [activeStep, setActiveStep] = useState(0);
  const [completedSteps, setCompletedSteps] = useState(new Set());
  
  // Training recipient creation state
  const [showCreateRecipient, setShowCreateRecipient] = useState(false);
  const [showOptionalFields, setShowOptionalFields] = useState(false);
  const [showMoreProjectTypes, setShowMoreProjectTypes] = useState(false);
  const [manualAddressMode, setManualAddressMode] = useState(false);
  const [newRecipientData, setNewRecipientData] = useState({
    name: '',
    contactPerson: '',
    email: '',
    phone: '',
    industry: '',
    address: '',
    website: '',
    description: '',
    location: null,
    img: ''
  });

  const [projectTitle, setProjectTitle] = useState(project?.title || "Title");
  const [projectType, setProjectType] = useState(project?.projectType || project?.type || "Type");
  const [projectTopics, setProjectTopics] = useState(() => {
    if (!project?.tags) return JSON.stringify([]);
    if (typeof project.tags === 'string') return project.tags;
    // If it's an array or object, stringify it
    return JSON.stringify(project.tags);
  });
  const [projectDescription, setProjectDescription] = useState(project?.summary || project?.description || "Description");
  const readDay = (saved) => readProjectDay(saved, project?.project_settings?.timezone);
  const [projectStartDate, setProjectStartDate] = useState(readDay(project?.startDate) ?? today);
  const [projectEndDate, setProjectEndDate] = useState(readDay(project?.endDate) ?? today);
  const [projectLocation, setProjectLocation] = useState(project?.location || "location");
  const [selectedTrainingRecipient, setSelectedTrainingRecipient] = useState(null);
  const [selectedInstructor, setSelectedInstructor] = useState(null);
  const [selectedCurriculum, setSelectedCurriculum] = useState(null);
  // The curriculum the form was filled in with. A project can have others the form does not show.
  const [shownCurriculumId, setShownCurriculumId] = useState(null);
  // For new projects, use empty string to trigger browser timezone auto-detection
  const [projectTimezone, setProjectTimezone] = useState(project?.project_settings?.timezone || "");

  // Set initial training recipient for editing
  useEffect(() => {
    if (project?.trainingRecipientId) {
      // If editing a project, we need to fetch the training recipient details
      const fetchTrainingRecipient = async () => {
        try {
          const response = await axios.get('/api/training-recipients/fetchTrainingRecipients', {
            params: {
              sub_organizationId: currentUser?.sub_organizationId
            }
          });
          const recipient = response.data.find(r => r.id === project.trainingRecipientId);
          if (recipient) {
            setSelectedTrainingRecipient(recipient);
          }
        } catch (error) {
          console.error('Error fetching training recipient for editing:', error);
        }
      };
      fetchTrainingRecipient();
    }
  }, [project]);

  // Set initial instructor for editing
  useEffect(() => {
    if (project?.instructorId) {
      // If editing a project, we need to fetch the instructor details
      const fetchInstructor = async () => {
        try {
          const response = await axios.get('/api/instructors/fetchInstructors', {
            params: {
              status: 'active'
            }
          });
          const instructor = response.data.find(i => i.id === project.instructorId);
          if (instructor) {
            setSelectedInstructor(instructor);
          }
        } catch (error) {
          console.error('Error fetching instructor for editing:', error);
        }
      };
      fetchInstructor();
    }
  }, [project]);

  // Auto-select instructor when user has instructor role (creating new project)
  useEffect(() => {
    if (isCreating && currentUser?.email) {
      // Check if user is an instructor by role or appRole
      const userRole = currentUser.role?.toLowerCase() || '';
      const appRoleSlug = currentUser.appRole?.slug?.toLowerCase() || '';
      const isInstructorUser = userRole === 'instructor' || appRoleSlug === 'instructor';

      if (isInstructorUser) {
        const findMatchingInstructor = async () => {
          try {
            const response = await axios.get('/api/instructors/fetchInstructors', {
              params: {
                status: 'active'
              }
            });
            const matchingInstructor = response.data.find(
              i => i.email?.toLowerCase() === currentUser.email.toLowerCase()
            );
            if (matchingInstructor) {
              setSelectedInstructor(matchingInstructor);
              setFieldValue("instructor", matchingInstructor.id.toString());
            }
          } catch (error) {
            console.error('Error auto-selecting instructor:', error);
          }
        };
        findMatchingInstructor();
      }
    }
  }, [isCreating, currentUser]);

  // Set initial curriculum for editing
  useEffect(() => {
    // Check if project has curriculum data through project_curriculums relation
    if (project?.project_curriculums && project.project_curriculums.length > 0) {
      // Get the first curriculum (assuming one curriculum per project for now)
      const projectCurriculum = project.project_curriculums[0];
      if (projectCurriculum?.curriculum) {
        setSelectedCurriculum(projectCurriculum.curriculum);
        setShownCurriculumId(projectCurriculum.curriculum.id);
        setFieldValue("curriculum", projectCurriculum.curriculum.id.toString());
      }
    } else if (project?.curriculumId) {
      // Fallback: If curriculumId is directly on project, fetch the curriculum details
      const fetchCurriculum = async () => {
        try {
          const response = await axios.get('/api/curriculums/fetchCurriculums');
          const curriculum = response.data.find(c => c.id === project.curriculumId);
          if (curriculum) {
            setSelectedCurriculum(curriculum);
            setShownCurriculumId(curriculum.id);
            setFieldValue("curriculum", curriculum.id.toString());
          }
        } catch (error) {
          console.error('Error fetching curriculum for editing:', error);
        }
      };
      fetchCurriculum();
    }
  }, [project]);

  const ProjectSchema = Yup.object().shape({
    title: Yup.string().max(255).required("Title is required"),
    type: Yup.string().required("Type is required"),
    deliveryMethod: Yup.string().required("Delivery method is required"),
    description: Yup.string().max(191),
    trainingRecipient: Yup.string().when([], {
      is: () => !showCreateRecipient,
      then: (schema) => schema.required("Training recipient is required"),
      otherwise: (schema) => schema.notRequired()
    }),
    curriculum: Yup.string().required("Curriculum is required"),
  });

  const [openAlert, setOpenAlert] = useState(false);
  const [showCancelConfirmation, setShowCancelConfirmation] = useState(false);


  const handleAlertClose = () => {
    setOpenAlert(!openAlert);
    onCancel();
  };


  const handleOnChange = (event) => {
    switch (event.target.id) {
      case "project-title":
        setProjectTitle(event.target.value);
        break;
      default:
        break;
    }
  };


  const formik = useFormik({
    initialValues: getInitialValues(project),
    validationSchema: ProjectSchema,
    onSubmit: async (values, { setSubmitting }) => {
      try {
        // If user is creating a new training recipient, create it first
        let trainingRecipientId = selectedTrainingRecipient ? selectedTrainingRecipient.id : null;

        if (showCreateRecipient && newRecipientData.name) {
          try {
            const recipientResponse = await axios.post('/api/training-recipients/create', {
              ...newRecipientData,
              sub_organizationId: currentUser?.sub_organizationId
            });

            if (recipientResponse.data.success) {
              trainingRecipientId = recipientResponse.data.trainingRecipient.id;
              dispatch(openSnackbar({
                open: true,
                message: 'Training recipient created successfully.',
                variant: 'alert',
                alert: { color: 'success' }
              }));
            }
          } catch (error) {
            console.error('Error creating training recipient:', error);
            // Global dialog already shown by axios interceptor for limit errors
            if (error?._limitHandled) {
              setSubmitting(false);
              return;
            }
            dispatch(openSnackbar({
              open: true,
              message: refusalText(error, 'Failed to create training recipient. Please try again.'),
              variant: 'alert',
              alert: { color: 'error' }
            }));
            setSubmitting(false);
            return;
          }
        }

        // Use current logged-in user's ID (from WorkOS)
        const createdByUserId = currentUser?.id || currentUser?.workos_user_id;

        if (!createdByUserId) {
          dispatch(openSnackbar({
            open: true,
            message: 'Unable to identify current user. Please refresh and try again.',
            variant: 'alert',
            alert: { color: 'error' }
          }));
          setSubmitting(false);
          return;
        }

        // Validate sub_organizationId is set - this ensures project is created in correct org context
        if (!currentUser?.sub_organizationId) {
          dispatch(openSnackbar({
            open: true,
            message: 'Unable to determine your current sub-organization. Please try refreshing the page.',
            variant: 'alert',
            alert: { color: 'error' }
          }));
          setSubmitting(false);
          return;
        }

        const newProject = {
          sortorder: 1,
          cuid: createId(),
          sub_organizationId: currentUser.sub_organizationId,
          createdBy: createdByUserId, // Use logged-in user's WorkOS ID
          createdAt: today,
          published: values.shared,
          title: values.title,
          summary: projectDescription,
          duration: 180,
          tags: projectTopics,
          projectType: values.type,
          deliveryMethod: values.deliveryMethod,
          projectCategory: "automotive",
          projectStatus: "started",
          startDate: dayToSave(projectStartDate),
          endDate: dayToSave(projectEndDate),
          color: "",
          language: values.language,
          location: projectLocation,
          trainingRecipientId: trainingRecipientId,
          instructorId: selectedInstructor ? selectedInstructor.id : null,
          curriculumId: selectedCurriculum ? selectedCurriculum.id : null,
          isDefaultCurriculum: selectedCurriculum?.isDefault === true,
          timezone: projectTimezone,
        };
        if (project) {
          // Update existing project. The training recipient and the curriculum are sent only when
          // the person changed them: the form shows one curriculum, and a recipient it could not
          // load must not be cleared.
          const chosenCurriculumId = selectedCurriculum ? selectedCurriculum.id : null;
          const recipientChanged = trainingRecipientId !== null && trainingRecipientId !== project.trainingRecipientId;
          const updateData = {
            id: project.id,
            title: values.title,
            description: projectDescription,
            type: values.type,
            deliveryMethod: values.deliveryMethod,
            tags: projectTopics,
            startDate: dayToSave(projectStartDate, project.startDate, readDay),
            endDate: dayToSave(projectEndDate, project.endDate, readDay),
            language: values.language,
            location: projectLocation,
            ...(recipientChanged && { trainingRecipientId }),
            instructorId: selectedInstructor ? selectedInstructor.id : null,
            ...(chosenCurriculumId !== shownCurriculumId && {
              curriculumId: chosenCurriculumId,
              replacedCurriculumId: shownCurriculumId
            }),
            sharing: values.shared,
          };
          
          dispatch(updateProject(updateData)).then(async (result) => {
            if (result.success) {
              // If an instructor was selected, update their assignment as main project instructor
              if (selectedInstructor) {
                try {
                  // First check if instructor is already assigned to project
                  const existingResponse = await axios.get(`/api/projects/instructors?projectId=${project.id}`);
                  const existingInstructors = existingResponse.data.instructors || [];
                  const existingInstructor = existingInstructors.find(pi => pi.instructor.id === selectedInstructor.id);
                  
                  if (existingInstructor) {
                    // Update existing instructor to main type
                    await axios.put(`/api/projects/instructors?projectId=${project.id}`, {
                      instructorId: selectedInstructor.id,
                      instructorType: 'main'
                    });
                  } else {
                    // Add new instructor as main
                    await axios.post(`/api/projects/instructors?projectId=${project.id}`, {
                      instructorId: selectedInstructor.id,
                      instructorType: 'main'
                    });
                  }
                } catch (error) {
                  console.error('Error updating instructor assignment:', error);
                  // Don't fail the project update if instructor assignment fails
                }
              }

              // Refresh the projects list to show updated data
              dispatch(getProjects(true)); // Force refresh after project update
              
              dispatch(
                openSnackbar({
                  open: true,
                  message: result.message || "Project updated successfully.",
                  variant: "alert",
                  alert: {
                    color: "success",
                  },
                  close: false,
                })
              );
              onCancel(); // Close the modal after successful update
            } else {
              dispatch(
                openSnackbar({
                  open: true,
                  message: result.message || "Failed to update project.",
                  variant: "alert",
                  alert: {
                    color: "error",
                  },
                  close: false,
                })
              );
            }
            setSubmitting(false);
          });
        } else {
          // Create new project
          dispatch(setLoading({
            message: "Creating your project...",
            subtitle: "Setting up your workspace and redirecting you to the project page",
            type: "project-creation"
          }));
          
          const result = await dispatch(addProject(newProject, isAdding));
          
          if (result.success) {
            // Instructor is now assigned atomically in db-create-project.js API

            dispatch(
              openSnackbar({
                open: true,
                message: "Project added successfully.",
                variant: "alert",
                alert: {
                  color: "success",
                },
                close: false,
              })
            );
            
            // Close modal but keep loading overlay during redirect
            onCancel();
            
            // Update loading message for navigation
            dispatch(setLoading({
              message: "Redirecting to project...",
              subtitle: "Opening your new project workspace",
              type: "navigation"
            }));
            
            // Small delay to show success message then redirect
            setTimeout(() => {
              router.push(`/projects/${result.projectId}`);
            }, 1000);
          } else {
            dispatch(clearLoading());
            dispatch(
              openSnackbar({
                open: true,
                message: result.error || "Failed to create project.",
                variant: "alert",
                alert: {
                  color: "error",
                },
                close: false,
              })
            );
            setSubmitting(false);
          }
        }
      } catch (error) {
        console.error(error);
        dispatch(clearLoading());
        setSubmitting(false);
      }
    },
  });

  const {
    errors,
    touched,
    handleSubmit,
    isSubmitting,
    getFieldProps,
    setFieldValue,
    setFieldTouched,
    dirty,
    values,
  } = formik;

  // Auto-generate project title when training recipient and project type are selected (only for new projects)
  useEffect(() => {
    // Get recipient name from either selected recipient or new recipient being created
    const recipientName = selectedTrainingRecipient?.name || (showCreateRecipient ? newRecipientData.name : '');

    if (!project && recipientName && values.type && !values.title) {
      const projectType = values.type || '';
      const generatedTitle = `${recipientName} | ${projectType}`;
      setFieldValue("title", generatedTitle);
      setProjectTitle(generatedTitle);
    }
  }, [selectedTrainingRecipient, showCreateRecipient, newRecipientData.name, values.type, values.title, project, setFieldValue]);

  // Check if form has unsaved changes
  const hasUnsavedChanges = () => {
    return dirty ||
      activeStep > 0 ||
      selectedTrainingRecipient !== null ||
      selectedCurriculum !== null ||
      selectedInstructor !== null ||
      projectTitle !== (project?.title || "Title") ||
      projectDescription !== (project?.summary || project?.description || "Description");
  };

  // Track form changes and notify parent
  useEffect(() => {
    if (getStateChange) {
      getStateChange(hasUnsavedChanges());
    }
  }, [dirty, activeStep, selectedTrainingRecipient, selectedCurriculum, selectedInstructor, projectTitle, projectDescription, getStateChange, project]);

  // Handle close confirmation triggered by parent (backdrop click or escape key)
  useEffect(() => {
    if (triggerCloseConfirmation) {
      // Show the confirmation dialog
      setShowCancelConfirmation(true);
      // Reset the trigger in parent
      if (onCloseConfirmationHandled) {
        onCloseConfirmationHandled();
      }
    }
  }, [triggerCloseConfirmation, onCloseConfirmationHandled]);

  // Handle cancel button click - show confirmation if there are changes
  const handleCancelClick = () => {
    if (hasUnsavedChanges()) {
      setShowCancelConfirmation(true);
    } else {
      onCancel();
    }
  };

  // Confirm cancel and close form
  const handleConfirmCancel = () => {
    setShowCancelConfirmation(false);
    onCancel();
  };

  function handleTopicsChange(topics) {
    // Ensure topics is always an array of strings
    const sanitizedTopics = Array.isArray(topics) 
      ? topics.map(topic => typeof topic === 'string' ? topic : String(topic || '')).filter(Boolean)
      : [];
    const JSONTopics = JSON.stringify(sanitizedTopics);
    setProjectTopics(JSONTopics);
  }

  function handleTextChange(text) {
    setProjectDescription(text);
  }

  function handleStartDateChange(date) {
    //const mysqlStartDate = new Date(date).toISOString().slice(0, 19).replace("T", " ");
    setProjectStartDate(date);
  }
  function handleEndDateChange(date) {
    //const mysqlEndDate = new Date(date).toISOString().slice(0, 19).replace("T", " ");
    setProjectEndDate(date);
  }

  function handleLocationChange(location) {
    if (location) {
      const JSONLocation = JSON.stringify(location);
      setProjectLocation(JSONLocation);
      
    } else {
      setProjectLocation('');
    }
  }

  function handleTrainingRecipientChange(recipient) {
    // Check if this is a new recipient being created (has isNew flag)
    if (recipient && recipient.isNew) {
      // Redirect to the create form
      setShowCreateRecipient(true);
      setNewRecipientData(prev => ({
        ...prev,
        name: recipient.name // Pre-fill with the searched name
      }));
      // Don't set the field value yet, it will be set when recipient is created
    } else {
      // Existing recipient selected
      setSelectedTrainingRecipient(recipient);
      // Update the form value with the recipient ID (convert to string for validation)
      setFieldValue("trainingRecipient", recipient && recipient.id ? recipient.id.toString() : "");
    }
  }

  function handleInstructorChange(instructor) {
    setSelectedInstructor(instructor);
    // Update the form value with the instructor ID (convert to string for validation)
    setFieldValue("instructor", instructor && instructor.id ? instructor.id.toString() : "");
    
    // Force validation to ensure form recognizes the change
    if (instructor && instructor.id) {
      setFieldTouched('instructor', true, false);
    }
  }

  function handleCurriculumChange(curriculum) {
    setSelectedCurriculum(curriculum);
    // Update the form value with the curriculum ID (convert to string for validation)
    setFieldValue("curriculum", curriculum && curriculum.id ? curriculum.id.toString() : "");

    // Auto-populate topics from curriculum if available
    if (curriculum?.topics && curriculum.topics.length > 0) {
      const topicTitles = curriculum.topics.map(t => t.title);
      setProjectTopics(JSON.stringify(topicTitles));
    }
  }

  const datesAreFilledIn = () => {
    const problem = projectDatesProblem(projectStartDate, projectEndDate);
    if (!problem) return true;
    dispatch(openSnackbar({
      open: true,
      message: problem,
      variant: 'alert',
      alert: { color: 'warning' }
    }));
    return false;
  };

  // Step navigation functions
  const handleNext = (e) => {
    e.preventDefault(); // Prevent form submission
    e.stopPropagation(); // Stop event bubbling
    
    // Validate current step before proceeding
    if (activeStep === 0) {
      // Step 1: Project Type - validate type selection
      if (!formik.values.type) {
        dispatch(openSnackbar({
          open: true,
          message: 'Please select a project type to continue.',
          variant: 'alert',
          alert: { color: 'warning' }
        }));
        return;
      }
    } else if (activeStep === 1) {
      // Step 2: Training Recipient - validate recipient selection or new recipient data
      if (!formik.values.trainingRecipient && !showCreateRecipient) {
        dispatch(openSnackbar({
          open: true,
          message: 'Please select a training recipient to continue.',
          variant: 'alert',
          alert: { color: 'warning' }
        }));
        return;
      }

      // If creating new recipient, validate required fields
      if (showCreateRecipient && !newRecipientData.name) {
        dispatch(openSnackbar({
          open: true,
          message: 'Please enter an organization name to continue.',
          variant: 'alert',
          alert: { color: 'warning' }
        }));
        return;
      }
    } else if (activeStep === 2) {
      // Step 3: Basic Information - validate title, delivery method, curriculum
      if (!formik.values.title || !formik.values.deliveryMethod || !formik.values.curriculum) {
        dispatch(openSnackbar({
          open: true,
          message: 'Please complete all required fields in this step.',
          variant: 'alert',
          alert: { color: 'warning' }
        }));
        return;
      }
    } else if (activeStep === DATES_STEP && !datesAreFilledIn()) {
      return;
    }

    setCompletedSteps(prev => new Set([...prev, activeStep]));
    setActiveStep((prevActiveStep) => prevActiveStep + 1);
  };

  const handleBack = (e) => {
    e.preventDefault(); // Prevent form submission
    e.stopPropagation(); // Stop event bubbling
    setActiveStep((prevActiveStep) => prevActiveStep - 1);
  };

  const handleStepClick = (step) => {
    setActiveStep(step);
  };

  // Custom form submit handler
  const handleFormSubmit = (e) => {
    // Only allow submission if we're on the final step
    if (activeStep !== steps.length - 1) {
      e.preventDefault();
      e.stopPropagation();
      return false;
    }
    // The steps can be clicked too, past the check of the dates
    if (!datesAreFilledIn()) {
      e.preventDefault();
      setActiveStep(DATES_STEP);
      return false;
    }
    // If we're on the final step, let Formik handle the submission
    handleSubmit(e);
  };

  // Handle creating new training recipient
  const handleCreateRecipient = async () => {
    if (!newRecipientData.name) {
      dispatch(openSnackbar({
        open: true,
        message: 'Please enter a name for the training recipient.',
        variant: 'alert',
        alert: { color: 'warning' }
      }));
      return;
    }

    try {
      const response = await axios.post('/api/training-recipients/create', {
        ...newRecipientData,
        sub_organizationId: currentUser?.sub_organizationId
      });

      if (response.data.success) {
        const newRecipient = response.data.trainingRecipient;
        setSelectedTrainingRecipient(newRecipient);
        setFieldValue("trainingRecipient", newRecipient.id.toString());
        
        dispatch(openSnackbar({
          open: true,
          message: response.data.message || 'Training recipient created successfully!',
          variant: 'alert',
          alert: { color: 'success' }
        }));
        
        setShowCreateRecipient(false);
        setNewRecipientData({
          name: '',
          contactPerson: '',
          email: '',
          phone: '',
          industry: '',
          address: '',
          website: '',
          description: '',
          location: null,
          img: ''
        });
      }
    } catch (error) {
      // Global dialog already shown by axios interceptor for limit errors
      if (error?._limitHandled) return;
      dispatch(openSnackbar({
        open: true,
        message: refusalText(error, 'Failed to create training recipient.'),
        variant: 'alert',
        alert: { color: 'error' }
      }));
    }
  };

  // Handle new recipient data change
  const handleNewRecipientChange = (field, value) => {
    setNewRecipientData(prev => ({ ...prev, [field]: value }));
  };

  // Handle new recipient location change
  function handleNewRecipientLocationChange(location) {
    if (location) {
      const JSONLocation = JSON.stringify(location);
      setNewRecipientData(prev => ({
        ...prev,
        address: location.formatted_address || location.description || '',
        location: location,
        img: location.imageUrl || '' // Store the image URL for the training recipient
      }));
      
      // If location has an image URL, notify user it will be used for the training recipient
      if (location.imageUrl) {
        dispatch(
          openSnackbar({
            open: true,
            message: `Location image will be used for training recipient: ${location.description}`,
            variant: "alert",
            alert: {
              color: "success",
            },
            close: false,
          })
        );
      }
    } else {
      setNewRecipientData(prev => ({
        ...prev,
        address: '',
        location: null,
        img: ''
      }));
    }
  }

  const getStepIcon = (step, index) => {
    if (completedSteps.has(index)) {
      return <CheckCircleOutlined style={{ color: '#52c41a' }} />;
    }
    if (index === activeStep) {
      return step.icon;
    }
    return step.icon;
  };

  // Step content renderers
  const renderStepContent = (step) => {
    switch (step) {
      case 0:
        return renderProjectTypeSelection();
      case 1:
        return renderTrainingRecipientSelection();
      case 2:
        return renderBasicInformation();
      case 3:
        return renderContentAndTopics();
      case 4:
        return renderScheduleAndLocation();
      case 5:
        return renderReviewAndSubmit();
      default:
        return null;
    }
  };

  const renderProjectTypeSelection = () => {
    const visibleTypes = showMoreProjectTypes ? projectTypes : projectTypes.slice(0, 3);
    const hasMoreTypes = projectTypes.length > 3;

    return (
      <Fade in={activeStep === 0}>
        <Box>
          <Grid container spacing={3}>
            <Grid size={12}>
              <Grid container spacing={2}>
                {visibleTypes.map((type) => (
                  <Grid
                    key={type.value}
                    size={{
                      xs: 12,
                      sm: 6,
                      md: 4
                    }}>
                    <Card
                      sx={{
                        cursor: 'pointer',
                        height: '100%',
                        border: formik.values.type === type.value ? 2 : 1,
                        borderColor: formik.values.type === type.value ? type.color : 'divider',
                        bgcolor: formik.values.type === type.value ? `${type.color}08` : 'background.paper',
                        transition: 'all 0.2s ease-in-out',
                        '&:hover': {
                          borderColor: type.color,
                          bgcolor: `${type.color}08`,
                          transform: 'translateY(-2px)',
                          boxShadow: 3
                        }
                      }}
                      onClick={() => {
                        setFieldValue("type", type.value);
                        setProjectType(type.value);
                        // Automatically move to next step after selecting project type
                        setCompletedSteps(prev => new Set([...prev, 0]));
                        setActiveStep(1);
                      }}
                    >
                      <CardContent sx={{ textAlign: 'center', p: 3 }}>
                        <Typography variant="h2" sx={{ fontSize: '2rem', mb: 1 }}>
                          {type.icon}
                        </Typography>
                        <Typography variant="h6" gutterBottom sx={{ color: type.color, fontWeight: 600 }}>
                          {type.title}
                        </Typography>
                        <Typography variant="body2" color="textSecondary">
                          {type.description}
                        </Typography>
                      </CardContent>
                    </Card>
                  </Grid>
                ))}
              </Grid>
              {hasMoreTypes && (
                <Box sx={{ display: 'flex', justifyContent: 'center', mt: 2 }}>
                  <Button
                    variant="text"
                    size="small"
                    onClick={() => setShowMoreProjectTypes(!showMoreProjectTypes)}
                    endIcon={showMoreProjectTypes ? <UpOutlined /> : <DownOutlined />}
                    sx={{ color: 'text.secondary' }}
                  >
                    {showMoreProjectTypes ? 'Show less' : `Show ${projectTypes.length - 3} more types`}
                  </Button>
                </Box>
              )}
              {touched.type && errors.type && (
                <FormHelperText error sx={{ mt: 2 }}>{errors.type}</FormHelperText>
              )}
            </Grid>
          </Grid>
        </Box>
      </Fade>
    );
  };

  const renderTrainingRecipientSelection = () => (
    <Fade in={activeStep === 1}>
      <Box>
        <Grid container spacing={3}>
          {!showCreateRecipient ? (
            <>
              <Grid size={12}>
                <Typography variant="subtitle1" gutterBottom>
                  Select Training Recipient *
                </Typography>
                <Typography variant="body2" color="textSecondary" sx={{ mb: 1.5 }}>
                  The company or organization whose employees will be trained in this project.
                </Typography>
                <TrainingRecipientPicker
                  handleTrainingRecipientChange={handleTrainingRecipientChange}
                  initialValue={selectedTrainingRecipient}
                  error={Boolean(touched.trainingRecipient && errors.trainingRecipient)}
                  helperText={touched.trainingRecipient && errors.trainingRecipient}
                />
              </Grid>
              
              <Grid size={12}>
                <Divider sx={{ my: 2 }} />
                <Box sx={{ textAlign: 'center' }}>
                  <Typography variant="body2" color="textSecondary" gutterBottom>
                    Don't see the organization you're looking for?
                  </Typography>
                  <Button
                    variant="outlined"
                    startIcon={<PlusOutlined />}
                    onClick={() => setShowCreateRecipient(true)}
                    sx={{ mt: 1 }}
                  >
                    Create New Training Recipient
                  </Button>
                </Box>
              </Grid>
            </>
          ) : (
            <>
              <Grid size={12}>
                <Button
                  variant="text"
                  startIcon={<ArrowLeftOutlined />}
                  onClick={() => {
                    setShowCreateRecipient(false);
                    setManualAddressMode(false);
                    setNewRecipientData({
                      name: '',
                      contactPerson: '',
                      email: '',
                      phone: '',
                      industry: '',
                      address: '',
                      website: '',
                      description: '',
                      location: null,
                      img: ''
                    });
                  }}
                  sx={{ mb: 1 }}
                >
                  Back to selection
                </Button>
                <Paper elevation={1} sx={{ p: { xs: 1.5, sm: 2, md: 3 }, bgcolor: 'grey.50' }}>
                  <Grid container spacing={{ xs: 1.5, sm: 2 }}>
                    {/* Required fields */}
                    <Grid size={12}>
                      <TextField
                        fullWidth
                        label="Training Recipient Name *"
                        value={newRecipientData.name}
                        onChange={(e) => handleNewRecipientChange('name', e.target.value)}
                        placeholder="Enter training recipient name"
                        helperText="The organization, group, or individual receiving the training"
                        size="small"
                      />
                    </Grid>
                    <Grid size={12}>
                      {!manualAddressMode ? (
                        <Button
                          variant="outlined"
                          size="small"
                          startIcon={<PlusOutlined />}
                          onClick={() => setManualAddressMode(true)}
                          sx={{ mt: 0.5 }}
                        >
                          Add Address
                        </Button>
                      ) : (
                        <>
                          <Stack
                            direction="row"
                            sx={{
                              alignItems: "center",
                              justifyContent: "space-between",
                              mt: 0.5,
                              mb: 1
                            }}>
                            <Typography variant="subtitle2">Address</Typography>
                            <Button
                              variant="text"
                              size="small"
                              onClick={() => {
                                setManualAddressMode(false);
                                handleNewRecipientLocationChange(null);
                              }}
                              sx={{ color: 'text.secondary', textTransform: 'none' }}
                            >
                              Remove
                            </Button>
                          </Stack>
                          <GoogleMaps
                            handleLocationChange={handleNewRecipientLocationChange}
                          />
                          <FormHelperText>
                            Search to auto-fill address details and retrieve business information including logo and images
                          </FormHelperText>
                        </>
                      )}
                    </Grid>

                    {/* Optional fields toggle */}
                    <Grid size={12}>
                      <Button
                        variant="text"
                        size="small"
                        onClick={() => setShowOptionalFields(!showOptionalFields)}
                        endIcon={showOptionalFields ? <UpOutlined /> : <DownOutlined />}
                        sx={{ color: 'text.secondary' }}
                      >
                        {showOptionalFields ? 'Hide' : 'Show'} optional fields
                      </Button>
                    </Grid>

                    {/* Optional fields - collapsible */}
                    <Grid sx={{ pt: '0 !important' }} size={12}>
                      <Collapse in={showOptionalFields}>
                        <Grid container spacing={{ xs: 1.5, sm: 2 }} sx={{ pt: 1.5 }}>
                          <Grid
                            size={{
                              xs: 12,
                              sm: 6
                            }}>
                            <TextField
                              fullWidth
                              label="Contact Person"
                              value={newRecipientData.contactPerson}
                              onChange={(e) => handleNewRecipientChange('contactPerson', e.target.value)}
                              placeholder="Enter contact person name"
                              size="small"
                            />
                          </Grid>
                          <Grid
                            size={{
                              xs: 12,
                              sm: 6
                            }}>
                            <TextField
                              fullWidth
                              label="Industry"
                              value={newRecipientData.industry}
                              onChange={(e) => handleNewRecipientChange('industry', e.target.value)}
                              placeholder="Enter industry type"
                              size="small"
                            />
                          </Grid>
                          <Grid
                            size={{
                              xs: 12,
                              sm: 6
                            }}>
                            <TextField
                              fullWidth
                              label="Email"
                              type="email"
                              value={newRecipientData.email}
                              onChange={(e) => handleNewRecipientChange('email', e.target.value)}
                              placeholder="Enter email address"
                              size="small"
                            />
                          </Grid>
                          <Grid
                            size={{
                              xs: 12,
                              sm: 6
                            }}>
                            <TextField
                              fullWidth
                              label="Phone"
                              value={newRecipientData.phone}
                              onChange={(e) => handleNewRecipientChange('phone', e.target.value)}
                              placeholder="Enter phone number"
                              size="small"
                            />
                          </Grid>
                          <Grid size={12}>
                            <TextField
                              fullWidth
                              label="Website"
                              value={newRecipientData.website}
                              onChange={(e) => handleNewRecipientChange('website', e.target.value)}
                              placeholder="Enter website URL"
                              size="small"
                            />
                          </Grid>
                          <Grid size={12}>
                            <TextField
                              fullWidth
                              multiline
                              rows={2}
                              label="Description"
                              value={newRecipientData.description}
                              onChange={(e) => handleNewRecipientChange('description', e.target.value)}
                              placeholder="Enter organization description"
                              size="small"
                            />
                          </Grid>
                        </Grid>
                      </Collapse>
                    </Grid>
                  </Grid>
                </Paper>
              </Grid>
            </>
          )}
        </Grid>
      </Box>
    </Fade>
  );

  const renderBasicInformation = () => (
    <Fade in={activeStep === 2}>
      <Box>
        <Grid container spacing={2.5}>
          {/* Project Title */}
          <Grid size={12}>
            <Typography
              variant="body2"
              sx={{
                color: "text.secondary",
                mb: 0.5
              }}>
              Project Title *
            </Typography>
            <TextField
              fullWidth
              placeholder="e.g., Sales Training Q1 2024"
              {...getFieldProps("title")}
              error={Boolean(touched.title && errors.title)}
              helperText={touched.title && errors.title}
              onChange={(e) => {
                const camelCaseValue = e.target.value
                  .toLowerCase()
                  .split(' ')
                  .map(word => word.charAt(0).toUpperCase() + word.slice(1))
                  .join(' ');
                setFieldValue("title", camelCaseValue);
                setProjectTitle(camelCaseValue);
              }}
            />
          </Grid>

          {/* Delivery Method */}
          <Grid
            size={{
              xs: 12,
              sm: 6
            }}>
            <Typography
              variant="body2"
              sx={{
                color: "text.secondary",
                mb: 0.5
              }}>
              Delivery Method *
            </Typography>
            <FormControl fullWidth>
              <Select
                {...getFieldProps("deliveryMethod")}
                error={Boolean(touched.deliveryMethod && errors.deliveryMethod)}
                displayEmpty
                renderValue={(selected) => {
                  if (!selected) {
                    return (
                      <Typography sx={{
                        color: "text.secondary"
                      }}>Select delivery method</Typography>
                    );
                  }
                  return selected;
                }}
              >
                {deliveryMethods.map((method) => (
                  <MenuItem key={method} value={method}>
                    {method}
                  </MenuItem>
                ))}
              </Select>
              {touched.deliveryMethod && errors.deliveryMethod && (
                <FormHelperText error>{errors.deliveryMethod}</FormHelperText>
              )}
            </FormControl>
          </Grid>

          {/* Instructor */}
          <Grid
            size={{
              xs: 12,
              sm: 6
            }}>
            <Typography
              variant="body2"
              sx={{
                color: "text.secondary",
                mb: 0.5
              }}>
              Instructor (optional)
            </Typography>
            <InstructorPicker
              handleInstructorChange={handleInstructorChange}
              initialValue={selectedInstructor}
              error={Boolean(touched.instructor && errors.instructor)}
              helperText={touched.instructor && errors.instructor}
            />
          </Grid>

          {/* Curriculum */}
          <Grid size={12}>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5, mb: 0.5 }}>
              <Typography variant="body2" sx={{
                color: "text.secondary"
              }}>
                Curriculum *
              </Typography>
              <Tooltip
                title="A curriculum defines the courses and learning activities for this project. Select a pre-built curriculum to automatically set up the training structure."
                placement="right"
                arrow
              >
                <InfoCircleOutlined style={{ fontSize: 14, color: 'inherit', opacity: 0.6, cursor: 'help' }} />
              </Tooltip>
            </Box>
            <CurriculumPicker
              handleCurriculumChange={handleCurriculumChange}
              initialValue={selectedCurriculum}
              error={Boolean(touched.curriculum && errors.curriculum)}
              helperText={touched.curriculum && errors.curriculum}
              projectTitle={formik.values.title}
            />
            {selectedCurriculum?.isDefault && (
              <Alert severity="info" sx={{ mt: 1.5 }}>
                <AlertTitle>Custom Curriculum</AlertTitle>
                A curriculum named &quot;{formik.values.title || 'Your Project'} - Curriculum&quot; will be created for this project. You can add courses to it later to use the calendar&apos;s full scheduling features.
              </Alert>
            )}
          </Grid>
        </Grid>
      </Box>
    </Fade>
  );

  const renderContentAndTopics = () => (
    <Fade in={activeStep === 3}>
      <Box>
        <Grid container spacing={3}>
          <Grid size={12}>
            <Typography variant="subtitle1" gutterBottom>
              Topics
            </Typography>
            <TagsPicker
              handleTagsChange={handleTopicsChange}
              value={projectTopics}
            />
          </Grid>

          <Grid size={12}>
            <Typography variant="subtitle1" gutterBottom>
              Language
            </Typography>
            <RadioGroup
              row
              {...getFieldProps("language")}
            >
              <FormControlLabel
                value="English"
                control={<Radio />}
                label="English"
              />
              <FormControlLabel
                value="French"
                control={<Radio />}
                label="French"
              />
            </RadioGroup>
          </Grid>


          <Grid size={12}>
            <Typography variant="subtitle1" gutterBottom>
              Description
            </Typography>
            <Box sx={{ 
              '& .quill': {
                bgcolor: theme.palette.mode === 'dark' ? 'dark.main' : 'grey.50',
                borderRadius: '4px',
                '& .ql-toolbar': {
                  bgcolor: theme.palette.mode === 'dark' ? 'dark.light' : 'grey.100',
                  borderColor: theme.palette.divider,
                  borderTopLeftRadius: '4px',
                  borderTopRightRadius: '4px',
                },
                '& .ql-container': {
                  borderColor: `${theme.palette.divider} !important`,
                  borderBottomLeftRadius: '4px',
                  borderBottomRightRadius: '4px',
                  '& .ql-editor': {
                    minHeight: 200,
                  },
                },
              },
            }}>
              <SimpleEditor handleTextChange={handleTextChange} />
            </Box>
          </Grid>
        </Grid>
      </Box>
    </Fade>
  );

  const renderScheduleAndLocation = () => (
    <Fade in={activeStep === 4}>
      <Box>
        <Grid container spacing={3}>
          <Grid size={12}>
            <Typography variant="subtitle1" gutterBottom>
              Project Dates
            </Typography>
            <Date_Picker
              handleStartDateChange={handleStartDateChange}
              handleEndDateChange={handleEndDateChange}
              startDate={projectStartDate}
              endDate={projectEndDate}
            />
          </Grid>
          <Grid
            size={{
              xs: 12,
              sm: 6
            }}>
            <TimezoneSelect
              value={projectTimezone}
              onChange={(value) => setProjectTimezone(value)}
              label="Project Timezone"
              helperText="All event times will be displayed in this timezone"
            />
          </Grid>
        </Grid>
      </Box>
    </Fade>
  );

  const renderReviewAndSubmit = () => (
    <Fade in={activeStep === 5}>
      <Box>
        <Grid container spacing={3}>
          <Grid size={12}>
            <Paper elevation={1} sx={{ p: 3, bgcolor: 'grey.50' }}>
              <Typography variant="h6" gutterBottom>
                Project Summary
              </Typography>
              <FormControlLabel
                control={
                  <Switch
                    {...getFieldProps("shared")}
                    checked={formik.values.shared}
                  />
                }
                label="Make this project available to everyone in the organization"
                sx={{ mb: 2 }}
              />
              <Grid container spacing={2}>
                <Grid size={6}>
                  <Typography variant="body2" color="textSecondary">Title:</Typography>
                  <Typography variant="body1">{formik.values.title}</Typography>
                </Grid>
                <Grid size={6}>
                  <Typography variant="body2" color="textSecondary">Type:</Typography>
                  <Typography variant="body1">{formik.values.type}</Typography>
                </Grid>
                <Grid size={6}>
                  <Typography variant="body2" color="textSecondary">Delivery Method:</Typography>
                  <Typography variant="body1">{formik.values.deliveryMethod}</Typography>
                </Grid>
                <Grid size={6}>
                  <Typography variant="body2" color="textSecondary">Language:</Typography>
                  <Typography variant="body1">{formik.values.language}</Typography>
                </Grid>
                <Grid size={6}>
                  <Typography variant="body2" color="textSecondary">Training Recipient:</Typography>
                  <Typography variant="body1">
                    {selectedTrainingRecipient?.name || (showCreateRecipient ? newRecipientData.name : 'Not selected')}
                  </Typography>
                </Grid>
                <Grid size={6}>
                  <Typography variant="body2" color="textSecondary">Curriculum:</Typography>
                  <Typography variant="body1">
                    {selectedCurriculum?.isDefault
                      ? `${formik.values.title || 'Untitled'} - Curriculum`
                      : selectedCurriculum?.title || 'Not selected'}
                  </Typography>
                </Grid>
                <Grid size={6}>
                  <Typography variant="body2" color="textSecondary">Instructor:</Typography>
                  <Typography variant="body1">
                    {selectedInstructor ? `${selectedInstructor.firstName} ${selectedInstructor.lastName}` : 'Not selected'}
                  </Typography>
                </Grid>
                <Grid size={6}>
                  <Typography variant="body2" color="textSecondary">Timezone:</Typography>
                  <Typography variant="body1">
                    {getTimezoneLabel(projectTimezone)}
                  </Typography>
                </Grid>
              </Grid>
            </Paper>
          </Grid>
        </Grid>
      </Box>
    </Fade>
  );

  return (
    <>
      <FormikProvider value={formik}>
        <LocalizationProvider dateAdapter={AdapterDateFns}>
          <Form
            autoComplete="off"
            noValidate
            onSubmit={handleFormSubmit}
          >
            <Grid container spacing={3}>
              <Grid size={12}>
                <MainCard
                  title={project ? "Edit Project" : steps[activeStep]?.label}
                  secondary={project ? undefined : steps[activeStep]?.description}
                  content={false}
                  sx={{
                    overflow: "visible",
                    display: 'flex',
                    flexDirection: 'column',
                    height: '80vh',
                    maxHeight: '800px'
                  }}
                >
                  {/* Scrollable Content Area */}
                  <Box sx={{ 
                    flex: 1,
                    overflow: 'auto',
                    p: 4,
                    paddingBottom: 2,
                    // Custom scrollbar styling
                    '&::-webkit-scrollbar': {
                      width: '8px',
                    },
                    '&::-webkit-scrollbar-track': {
                      background: 'transparent',
                    },
                    '&::-webkit-scrollbar-thumb': {
                      background: theme.palette.mode === 'dark' ? 'rgba(255, 255, 255, 0.2)' : 'rgba(0, 0, 0, 0.2)',
                      borderRadius: '4px',
                      '&:hover': {
                        background: theme.palette.mode === 'dark' ? 'rgba(255, 255, 255, 0.3)' : 'rgba(0, 0, 0, 0.3)',
                      }
                    },
                    '&::-webkit-scrollbar-thumb:active': {
                      background: theme.palette.mode === 'dark' ? 'rgba(255, 255, 255, 0.4)' : 'rgba(0, 0, 0, 0.4)',
                    },
                    // Firefox scrollbar styling
                    scrollbarWidth: 'thin',
                    scrollbarColor: theme.palette.mode === 'dark' 
                      ? 'rgba(255, 255, 255, 0.2) transparent' 
                      : 'rgba(0, 0, 0, 0.2) transparent',
                  }}>
                    {/* Horizontal Stepper */}
                    <Stepper
                      activeStep={activeStep}
                      orientation="horizontal"
                      sx={{
                        mb: 2,
                        '& .MuiStep-root': {
                          flex: 1,
                          px: 0,
                        },
                        '& .MuiStepLabel-root': {
                          flexDirection: 'column',
                          alignItems: 'center',
                          '& .MuiStepLabel-iconContainer': {
                            mb: 0.5,
                            paddingRight: 0,
                            '& .MuiSvgIcon-root': {
                              fontSize: '1.5rem'
                            }
                          },
                          '& .MuiStepLabel-labelContainer': {
                            width: '100%',
                            textAlign: 'center',
                          }
                        },
                        '& .MuiStepConnector-root': {
                          top: 12,
                          left: 'calc(-50% + 12px)',
                          right: 'calc(50% + 12px)',
                          '& .MuiStepConnector-line': {
                            borderTopWidth: 2
                          }
                        }
                      }}
                    >
                      {steps.map((step, index) => (
                        <Step key={step.label} completed={completedSteps.has(index)}>
                          <StepLabel
                            icon={index + 1}
                            onClick={() => handleStepClick(index)}
                            sx={{
                              cursor: 'pointer',
                              '& .MuiStepLabel-label': {
                                mt: 0.5,
                              }
                            }}
                          >
                            <Typography
                              variant="caption"
                              sx={{
                                display: 'block',
                                textAlign: 'center',
                                fontSize: { xs: '0.7rem', sm: '0.75rem' },
                                lineHeight: 1.2,
                                fontWeight: 500,
                                color: activeStep === index ? 'primary.main' : 'text.secondary'
                              }}
                            >
                              {step.label}
                            </Typography>
                          </StepLabel>
                        </Step>
                      ))}
                    </Stepper>

                    {/* Step Content */}
                    <Box sx={{ px: 2, py: 1, maxWidth: 800, mx: 'auto' }}>
                      {renderStepContent(activeStep)}
                    </Box>
                  </Box>

                  {/* Fixed Navigation Footer */}
                  <Box sx={{ 
                    flexShrink: 0,
                    borderTop: 1, 
                    borderColor: 'divider',
                    bgcolor: 'background.paper',
                    p: 3
                  }}>
                    <Box sx={{ display: 'flex', justifyContent: 'space-between', maxWidth: 800, mx: 'auto' }}>
                      <Box>
                        {!isCreating && (
                          <Tooltip title="Delete Project" placement="top">
                            <IconButton
                              onClick={() => setOpenAlert(true)}
                              size="large"
                              color="error"
                            >
                              <DeleteFilled />
                            </IconButton>
                          </Tooltip>
                        )}
                      </Box>

                      <Box sx={{ display: 'flex', gap: 2 }}>
                        <Button
                          type="button"
                          color="secondary"
                          onClick={handleCancelClick}
                          variant="outlined"
                        >
                          Cancel
                        </Button>
                        
                        {activeStep > 0 && (
                          <Button
                            type="button"
                            onClick={handleBack}
                            startIcon={<ArrowLeftOutlined />}
                            variant="outlined"
                          >
                            Back
                          </Button>
                        )}
                        
                        {activeStep < steps.length - 1 ? (
                          <Button
                            type="button"
                            onClick={handleNext}
                            endIcon={<ArrowRightOutlined />}
                            variant="contained"
                          >
                            Next
                          </Button>
                        ) : (
                          <Button
                            type="submit"
                            variant="contained"
                            disabled={isSubmitting}
                          >
                            {project ? "Update Project" : "Create Project"}
                          </Button>
                        )}
                      </Box>
                    </Box>
                  </Box>
                </MainCard>
              </Grid>
            </Grid>
          </Form>
        </LocalizationProvider>
      </FormikProvider>
      {!isCreating && (
        <AlertProjectDelete
          title={project.title}
          open={openAlert}
          handleClose={handleAlertClose}
        />
      )}

      {/* Confirmation dialog for unsaved changes */}
      <UnsavedChangesDialog
        open={showCancelConfirmation}
        onClose={() => setShowCancelConfirmation(false)}
        onDiscard={handleConfirmCancel}
      />
    </>
  );
};

AddProject.propTypes = {
  project: PropTypes.object,
  onCancel: PropTypes.func,
  getStateChange: PropTypes.func,
  triggerCloseConfirmation: PropTypes.bool,
  onCloseConfirmationHandled: PropTypes.func,
};

export default AddProject;
