import { useState, useEffect, useMemo } from 'react';

// material-ui
import {
  Autocomplete,
  TextField,
  Chip,
  Box,
  Typography,
  Skeleton,
  Stack,
  createFilterOptions
} from '@mui/material';

// assets
import { CloseOutlined } from '@ant-design/icons';

// project import
import { useDispatch } from 'store';
import { openSnackbar } from 'store/reducers/snackbar';
import { answerOf, refusalText } from 'utils/refusalText';

// ==============================|| TOPICS PICKER WITH SUGGESTIONS ||============================== //

const filter = createFilterOptions();

/** The titles in what a project or a curriculum holds as its topics: a list of titles or of topics, or such a list as JSON */
const titlesOf = (saved) => {
  let topics = saved;
  if (typeof saved === 'string') {
    try {
      topics = JSON.parse(saved);
    } catch (error) {
      return [];
    }
  }
  if (!Array.isArray(topics)) return [];
  return topics.map((topic) => (typeof topic === 'string' ? topic : topic?.title || topic?.label || '')).filter(Boolean);
};

/**
 * @param {string|Array} value - The chosen topics. The page holds them, this field keeps no copy of its own
 * @param {(titles: string[]) => void} handleTagsChange - Somebody chose another topic or took one out
 */
export default function TagsPicker({ handleTagsChange, value }) {
  const dispatch = useDispatch();
  const [topics, setTopics] = useState([]);
  const [typed, setTyped] = useState('');
  const [loading, setLoading] = useState(true);
  const selectedTopics = useMemo(() => titlesOf(value), [value]);

  const sayNo = (message) => {
    dispatch(openSnackbar({ open: true, message, variant: 'alert', alert: { color: 'error' }, close: false }));
  };

  // Load topics from database
  useEffect(() => {
    fetchTopics();
  }, []);

  const fetchTopics = async () => {
    setLoading(true);
    try {
      const data = await answerOf(await fetch('/api/topics'));
      // Transform topics to match expected format - convert to string array
      const topicTitles = data.map(topic => topic.title).filter(Boolean);
      setTopics(topicTitles);
    } catch (error) {
      console.error('Failed to fetch topics:', error);
      sayNo(refusalText(error, 'The list of topics could not be loaded'));
    } finally {
      setLoading(false);
    }
  };

  // Handle creating new topic
  const handleCreateNewTopic = async (inputValue) => {
    if (!inputValue.trim()) return null;

    try {
      const response = await fetch('/api/topics', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          title: inputValue.trim().toUpperCase(),
          description: null,
          color: null,
          icon: null
        }),
      });

      const topicTitle = (await answerOf(response)).title;

      // Add to the topics list
      setTopics(prev => [...prev, topicTitle]);

      return topicTitle;
    } catch (error) {
      console.error('Error creating topic:', error);
      sayNo(`"${inputValue.trim()}" was not added. ${refusalText(error, 'Please try again.')}`);
      setTyped(inputValue); // back in the field
    }
    return null;
  };

  const handleChange = async (event, newValue) => {
    // Process new values to handle creation of new topics
    const processedValue = [];
    
    for (const item of newValue) {
      if (typeof item === 'string') {
        // Check if it's a new topic (not in existing topics list). What was chosen before is never new
        if (!topics.includes(item) && !selectedTopics.includes(item)) {
          const newTopic = await handleCreateNewTopic(item);
          if (newTopic) {
            processedValue.push(newTopic);
          }
        } else {
          processedValue.push(item);
        }
      }
    }
    
    handleTagsChange(processedValue);
  };

  // Handle clicking on suggestion chips
  const handleSuggestionClick = (topic) => {
    if (!selectedTopics.includes(topic)) {
      handleTagsChange([...selectedTopics, topic]);
    }
  };

  // Filter out already selected topics from suggestions
  const availableSuggestions = topics
    .filter(topic => !selectedTopics.includes(topic))
    .slice(0, 8); // Show max 8 suggestions

  if (loading) {
    return (
      <Box>
        <Skeleton variant="rounded" height={52} animation="wave" sx={{ borderRadius: 1 }} />
        <Stack
          direction="row"
          spacing={1}
          sx={{
            alignItems: "center",
            mt: 1.5,
            flexWrap: 'wrap',
            gap: 0.5
          }}>
          <Skeleton animation="wave" height={16} width={70} />
          {[55, 65, 48, 60, 52].map((width, i) => (
            <Skeleton key={i} animation="wave" height={24} width={width} sx={{ borderRadius: 3 }} />
          ))}
        </Stack>
      </Box>
    );
  }

  return (
    <Box>
      <Autocomplete
        multiple
        id="topics-picker"
        options={topics}
        value={selectedTopics}
        inputValue={typed}
        onInputChange={(event, newText) => setTyped(newText)}
        freeSolo
        autoHighlight
        disableCloseOnSelect
        onChange={handleChange}
        filterOptions={(options, params) => {
          const filtered = filter(options, params);
          const { inputValue } = params;
          const isExisting = options.some((option) => inputValue === option);
          if (inputValue !== '' && !isExisting) {
            filtered.push(inputValue);
          }
          return filtered;
        }}
        getOptionLabel={(option) => option}
        renderOption={(props, option) => {
          const { key, ...otherProps } = props;
          return (
            <Box component="li" key={key} {...otherProps}>
              {!topics.includes(option) ? `Add "${option}"` : option}
            </Box>
          );
        }}
        renderValue={(value, getItemProps) =>
          value.map((option, index) => {
            const { key, ...tagProps } = getItemProps({ index });
            return (
              <Chip
                key={key || index}
                {...tagProps}
                variant="combined"
                color="primary"
                label={
                  <Typography variant="caption" sx={{
                    color: "primary.dark"
                  }}>
                    {option.toUpperCase()}
                  </Typography>
                }
                deleteIcon={<CloseOutlined style={{ fontSize: '0.875rem' }} />}
                size="small"
                sx={{
                  bgcolor: 'primary.lighter',
                  border: '1px solid',
                  borderColor: 'primary.light',
                  '& .MuiSvgIcon-root': {
                    color: 'primary.main',
                    '&:hover': {
                      color: 'primary.dark'
                    }
                  }
                }}
              />
            );
          })
        }
        renderInput={(params) => (
          <TextField
            {...params}
            placeholder="Add topics for your project"
            slotProps={{
              ...params.slotProps,

              input: {
              ...params.slotProps.input,
              }
            }}
          />
        )}
        sx={{
          '& .MuiOutlinedInput-root': {
            p: 1
          }
        }}
      />
      
      {/* Clickable Suggestions */}
      {availableSuggestions.length > 0 && (
        <Stack
          direction="row"
          spacing={1}
          sx={{
            alignItems: "center",
            mt: 1.5,
            flexWrap: 'wrap',
            gap: 1
          }}>
          <Typography variant="caption" sx={{
            color: "text.secondary"
          }}>
            Suggestions:
          </Typography>
          {availableSuggestions.map((topic, index) => (
            <Chip
              key={index}
              variant="outlined"
              onClick={() => handleSuggestionClick(topic)}
              label={<Typography variant="caption">{topic}</Typography>}
              size="small"
              sx={{
                cursor: 'pointer',
                '&:hover': {
                  bgcolor: 'primary.lighter',
                  borderColor: 'primary.main'
                }
              }}
            />
          ))}
        </Stack>
      )}
    </Box>
  );
}
