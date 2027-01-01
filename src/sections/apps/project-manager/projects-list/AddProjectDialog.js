import { useState } from "react";
import PropTypes from "prop-types";
import { Dialog, Slide, useMediaQuery } from "@mui/material";
import { PopupTransition } from "components/@extended/Transitions";
import AddProject from "./AddProject";

/** The window for a new project: over the whole screen on a phone. Its code is loaded when it opens (ProjectsList.js) */
const AddProjectDialog = ({ open, project, onClose }) => {
  const matchDownSM = useMediaQuery((theme) => theme.breakpoints.down("sm"));
  const [formHasChanges, setFormHasChanges] = useState(false);
  const [triggerCloseConfirmation, setTriggerCloseConfirmation] = useState(false);

  const handleCancel = () => {
    setFormHasChanges(false);
    onClose();
  };

  // A click beside the window, or Escape: with changes, AddProject asks first
  const handleDialogClose = () => {
    if (formHasChanges) {
      setTriggerCloseConfirmation(true);
    } else {
      handleCancel();
    }
  };

  return (
    <Dialog
      maxWidth="sm"
      fullWidth
      fullScreen={matchDownSM}
      onClose={handleDialogClose}
      open={open}
      sx={{
        "& .MuiDialog-paper": {
          p: 0,
          ...(matchDownSM && {
            margin: 0,
            maxWidth: '100%',
            maxHeight: '100%',
            borderRadius: 0
          })
        }
      }}
      slots={{
        transition: matchDownSM ? Slide : PopupTransition
      }}
      slotProps={{
        transition: matchDownSM ? { direction: "up" } : {}
      }}
    >
      <AddProject
        project={project}
        onCancel={handleCancel}
        getStateChange={setFormHasChanges}
        triggerCloseConfirmation={triggerCloseConfirmation}
        onCloseConfirmationHandled={() => setTriggerCloseConfirmation(false)}
      />
    </Dialog>
  );
};

AddProjectDialog.propTypes = { open: PropTypes.bool.isRequired, project: PropTypes.object, onClose: PropTypes.func.isRequired };

export default AddProjectDialog;
