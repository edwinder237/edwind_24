/**
 * Google Gemini AI Service
 *
 * Service for integrating with Google Gemini 2.5 Flash Lite API
 * Used for AI-powered summarization and content generation
 */

import {
  GoogleGenerativeAI,
  GoogleGenerativeAIAbortError,
  GoogleGenerativeAIError,
  GoogleGenerativeAIFetchError,
  GoogleGenerativeAIRequestInputError,
  GoogleGenerativeAIResponseError
} from '@google/generative-ai';
import { AI_MODEL } from '../constants.js';
import { logFailure } from '../errors/errorLog.js';

/** How long the AI service may take for a summary, in ms: the host stops the whole request after 15 seconds */
const LONGEST_SUMMARY = 10000;

/** Its time was over: before the service answered, or in the middle of its answer */
const isTooLate = (error) => error instanceof GoogleGenerativeAIAbortError || error.name === 'AbortError';

/** An error whose message is written for the person who asked */
export class AiError extends Error {
  constructor(message) {
    super(message);
    this.name = 'AiError';
  }
}

/** The SDK's errors set no name, and the build shortens their classes: most specific first */
const sdkNameOf = (error) => {
  if (error instanceof GoogleGenerativeAIAbortError) return 'GoogleGenerativeAIAbortError';
  if (error instanceof GoogleGenerativeAIFetchError) return 'GoogleGenerativeAIFetchError';
  if (error instanceof GoogleGenerativeAIRequestInputError) return 'GoogleGenerativeAIRequestInputError';
  if (error instanceof GoogleGenerativeAIResponseError) return 'GoogleGenerativeAIResponseError';
  return 'GoogleGenerativeAIError';
};

/** Gives an error of the SDK its name, so its log says which it is */
export const withSdkName = (error) => {
  if (error instanceof GoogleGenerativeAIError && !Object.hasOwn(error, 'name')) error.name = sdkNameOf(error);
  return error;
};

/**
 * Initialize Gemini AI client
 * Uses API key from environment variable
 */
const initGemini = () => {
  const apiKey = process.env.GOOGLE_GEMINI_API_KEY;

  if (!apiKey) {
    throw new Error('GOOGLE_GEMINI_API_KEY environment variable is not set');
  }

  return new GoogleGenerativeAI(apiKey);
};

/**
 * Summarize session notes into key highlights and challenges
 *
 * @param {string} sessionNotes - Raw session notes from training events
 * @param {object} attendanceData - Optional attendance data for the day
 * @param {number} attendanceData.present - Number of participants present
 * @param {number} attendanceData.late - Number of participants late
 * @param {number} attendanceData.absent - Number of participants absent
 * @param {number} attendanceData.total - Total number of participants
 * @param {string[]} attendanceData.absentNames - Names of absent participants
 * @param {object[]} parkingLotItems - Optional parking lot items (issues/questions)
 * @param {string} parkingLotItems[].type - Item type (issue or question)
 * @param {string} parkingLotItems[].title - Item title
 * @param {string} parkingLotItems[].priority - Item priority (low, medium, high)
 * @param {string} parkingLotItems[].status - Item status (open, in_progress, resolved)
 * @param {object} options - Optional AI settings
 * @param {string} options.tone - Tone preset: 'natural', 'formal', 'executive', or 'custom'
 * @param {string} options.customTone - Custom tone description (used when tone is 'custom')
 * @param {string} options.language - Output language code: 'auto', 'en', 'fr', 'es', 'pt', 'de'
 * @returns {Promise<{keyHighlights: string[], challenges: string[]}>}
 */
export const summarizeSessionNotes = async (sessionNotes, attendanceData = null, parkingLotItems = null, options = {}) => {
  try {
    const genAI = initGemini();
    const model = genAI.getGenerativeModel({ model: AI_MODEL });

    // Build attendance context if available
    let attendanceContext = '';
    if (attendanceData && attendanceData.total > 0) {
      const attendanceRate = Math.round(((attendanceData.present + attendanceData.late) / attendanceData.total) * 100);
      attendanceContext = `
Attendance Data:
- Total Participants: ${attendanceData.total}
- Present: ${attendanceData.present}
- Late: ${attendanceData.late}
- Absent: ${attendanceData.absent}
- Attendance Rate: ${attendanceRate}%
${attendanceData.absentNames && attendanceData.absentNames.length > 0 ? `- Absent Participants: ${attendanceData.absentNames.join(', ')}` : ''}
`;
    }

    // Build parking lot context if available
    let parkingLotContext = '';
    if (parkingLotItems && parkingLotItems.length > 0) {
      const openItems = parkingLotItems.filter(item => item.status !== 'resolved');
      const issues = openItems.filter(item => item.type === 'issue');
      const questions = openItems.filter(item => item.type === 'question');
      const highPriorityItems = openItems.filter(item => item.priority === 'high');

      parkingLotContext = `
Parking Lot Items (Open Issues & Questions):
- Total Open Items: ${openItems.length}
- Issues: ${issues.length}
- Questions: ${questions.length}
- High Priority Items: ${highPriorityItems.length}
${issues.length > 0 ? `\nOpen Issues:\n${issues.map(i => `  - [${i.priority}] ${i.title}`).join('\n')}` : ''}
${questions.length > 0 ? `\nOpen Questions:\n${questions.map(i => `  - [${i.priority}] ${i.title}`).join('\n')}` : ''}
`;
    }

    const hasParkingLot = parkingLotItems && parkingLotItems.length > 0;
    const hasAttendance = attendanceData && attendanceData.total > 0;

    // Build tone instruction
    const { tone = 'natural', customTone = '', language = 'auto' } = options;
    let toneInstruction = '';
    switch (tone) {
      case 'executive':
        toneInstruction = '\nTone: Use an executive briefing tone — concise, high-level, action-oriented, suitable for C-suite stakeholders.';
        break;
      case 'formal':
        toneInstruction = '\nTone: Use a formal, professional tone suitable for official reports and documentation.';
        break;
      case 'custom':
        if (customTone.trim()) {
          toneInstruction = `\nTone: Use the following tone: ${customTone.trim()}`;
        }
        break;
      case 'natural':
      default:
        toneInstruction = '\nTone: Use a natural, conversational yet professional tone.';
        break;
    }

    // Build language instruction
    const languageNames = { fr: 'French', es: 'Spanish', pt: 'Portuguese', de: 'German' };
    let languageInstruction = '';
    if (language && language !== 'auto' && language !== 'en' && languageNames[language]) {
      languageInstruction = `\nIMPORTANT: Write your entire response in ${languageNames[language]}. All highlights and challenges must be in ${languageNames[language]}.`;
    }

    const prompt = `You are an expert training analyst. Analyze the following training session notes${hasAttendance ? ', attendance data' : ''}${hasParkingLot ? ', and parking lot items' : ''} and extract:${toneInstruction}${languageInstruction}

1. Key Highlights: 3-5 positive outcomes, achievements, or important observations from the training
2. Challenges: 2-4 obstacles, issues, or areas that need improvement
${hasAttendance ? '\nIMPORTANT: Include attendance-related insights in your analysis. If attendance was good, mention it as a highlight. If there were absences or late arrivals, mention them as challenges with the names of absent participants if provided.' : ''}
${hasParkingLot ? '\nIMPORTANT: Include relevant parking lot items in your analysis. Open issues and unanswered questions should be reflected in the challenges section. High priority items should be emphasized.' : ''}
${attendanceContext}${parkingLotContext}
Session Notes:
${sessionNotes}

Please respond in JSON format with this exact structure:
{
  "keyHighlights": ["highlight 1", "highlight 2", "highlight 3"],
  "challenges": ["challenge 1", "challenge 2"]
}

Guidelines:
- Be concise and specific
- Focus on actionable insights
- Use complete sentences
- Order highlights and challenges chronologically, following the sequence of events in the session notes
- Ensure highlights are positive and challenges are constructive
${hasAttendance ? '- Include attendance insights when relevant (e.g., "Excellent attendance with all participants present" or "3 participants were absent: John, Jane, Bob - follow-up required")' : ''}
${hasParkingLot ? '- Include parking lot insights when relevant (e.g., "Several open questions need to be addressed" or "High priority issue: [issue title] requires immediate attention")' : ''}`;

    const result = await model.generateContent(prompt, { timeout: LONGEST_SUMMARY });
    const response = await result.response;
    const text = response.text();

    // Extract token usage metadata from response
    const usageMetadata = response.usageMetadata || {};
    const tokenUsage = {
      inputTokens: usageMetadata.promptTokenCount || null,
      outputTokens: usageMetadata.candidatesTokenCount || null,
      totalTokens: usageMetadata.totalTokenCount || null
    };

    // Parse JSON response, handling potential markdown formatting
    let jsonText = text.trim();

    // Remove markdown code blocks if present
    if (jsonText.startsWith('```json')) {
      jsonText = jsonText.replace(/```json\n?/g, '').replace(/```\n?$/g, '');
    } else if (jsonText.startsWith('```')) {
      jsonText = jsonText.replace(/```\n?/g, '');
    }

    // Try to extract JSON if it's embedded in other text
    const jsonMatch = jsonText.match(/\{[\s\S]*\}/);
    if (jsonMatch) {
      jsonText = jsonMatch[0];
    }

    let parsed;
    try {
      parsed = JSON.parse(jsonText);
    } catch (parseError) {
      // Gemini sometimes returns conversational text instead of JSON
      // (e.g. when notes are too short). Return a helpful fallback.
      parsed = {
        keyHighlights: ['Session notes recorded — add more detail for richer AI insights'],
        challenges: ['Notes were too brief for a full analysis — try adding more context']
      };
    }

    // Validate response structure
    if (!parsed.keyHighlights || !Array.isArray(parsed.keyHighlights)) {
      throw new Error('Invalid response: keyHighlights must be an array');
    }
    if (!parsed.challenges || !Array.isArray(parsed.challenges)) {
      throw new Error('Invalid response: challenges must be an array');
    }

    return {
      keyHighlights: parsed.keyHighlights,
      challenges: parsed.challenges,
      tokenUsage
    };

  } catch (error) {
    logFailure('[Gemini AI] Summarization error:', withSdkName(error));

    // Provide helpful user-friendly error messages
    if (isTooLate(error)) {
      throw new AiError('AI request timed out. Please try again with shorter session notes.');
    }
    if (error.message?.includes('API key') || error.message?.includes('API_KEY')) {
      throw new AiError('AI service is not configured. Please contact your administrator.');
    }
    if (error.message?.includes('quota') || error.message?.includes('QUOTA')) {
      throw new AiError('AI service quota exceeded. Please try again later.');
    }
    if (error.message?.includes('404') || error.message?.includes('not found')) {
      throw new AiError('AI service is temporarily unavailable. The AI model may be updating. Please try again in a few minutes.');
    }
    if (error.message?.includes('403') || error.message?.includes('permission') || error.message?.includes('Permission')) {
      throw new AiError('AI service access denied. Please contact your administrator to verify API configuration.');
    }
    if (error.message?.includes('429') || error.message?.includes('rate limit') || error.message?.includes('Rate limit')) {
      throw new AiError('Too many requests. Please wait a moment and try again.');
    }
    if (error.message?.includes('500') || error.message?.includes('503') || error.message?.includes('Internal')) {
      throw new AiError('AI service is experiencing issues. Please try again in a few minutes.');
    }
    if (error.message?.includes('timeout') || error.message?.includes('Timeout') || error.message?.includes('TIMEOUT')) {
      throw new AiError('AI request timed out. Please try again with shorter session notes.');
    }
    if (error.message?.includes('network') || error.message?.includes('Network') || error.message?.includes('ECONNREFUSED')) {
      throw new AiError('Unable to connect to AI service. Please check your internet connection.');
    }

    // Generic fallback - don't expose technical details
    throw new AiError('Unable to generate summary. Please try again or contact support if the issue persists.');
  }
};

/**
 * Generate a structured learning summary for a training report
 *
 * Takes all daily session notes across the project and produces a day-by-day
 * narrative organized by themes (e.g., "Day 1: Visibility & Data Integrity").
 *
 * @param {object[]} dailyNotes - Array of daily notes with date, sessionNotes, keyHighlights, challenges
 * @param {object} options - Optional settings
 * @param {string} options.tone - Tone preset
 * @param {string} options.language - Output language code
 * @param {string} options.projectTitle - Project title for context
 * @returns {Promise<{learningSummary: object[], tokenUsage: object}>}
 */
export const generateLearningSummary = async (dailyNotes, options = {}) => {
  try {
    const genAI = initGemini();
    const model = genAI.getGenerativeModel({ model: AI_MODEL });

    const { tone = 'executive', language = 'auto', projectTitle = '' } = options;

    // Build tone instruction
    let toneInstruction = '';
    switch (tone) {
      case 'executive':
        toneInstruction = '\nTone: Use an executive briefing tone — concise, high-level, action-oriented, suitable for C-suite stakeholders.';
        break;
      case 'formal':
        toneInstruction = '\nTone: Use a formal, professional tone suitable for official reports and documentation.';
        break;
      case 'natural':
        toneInstruction = '\nTone: Use a natural, conversational yet professional tone.';
        break;
      default:
        toneInstruction = '\nTone: Use an executive briefing tone — concise, high-level, action-oriented.';
        break;
    }

    // Build language instruction
    const languageNames = { fr: 'French', es: 'Spanish', pt: 'Portuguese', de: 'German' };
    let languageInstruction = '';
    if (language && language !== 'auto' && language !== 'en' && languageNames[language]) {
      languageInstruction = `\nIMPORTANT: Write your entire response in ${languageNames[language]}.`;
    }

    // Build the daily notes content
    const notesContent = dailyNotes
      .sort((a, b) => new Date(a.date) - new Date(b.date))
      .map((note, idx) => {
        let content = `--- Day ${idx + 1} (${note.date}) ---\n`;
        if (note.sessionNotes) content += `Session Notes:\n${note.sessionNotes}\n`;
        if (note.keyHighlights?.length > 0) content += `Key Highlights:\n${note.keyHighlights.map(h => `- ${h}`).join('\n')}\n`;
        if (note.challenges?.length > 0) content += `Challenges:\n${note.challenges.map(c => `- ${c}`).join('\n')}\n`;
        return content;
      })
      .join('\n');

    const prompt = `You are an expert training analyst writing a learning summary for a training report.${toneInstruction}${languageInstruction}

${projectTitle ? `Project: ${projectTitle}\n` : ''}
Below are the daily training notes from each day of the program. Analyze them and produce a structured learning summary organized by day, with each day having a theme title and key topics covered.

${notesContent}

Please respond in JSON format with this exact structure:
{
  "days": [
    {
      "dayNumber": 1,
      "theme": "Short theme title (e.g., 'Visibility & Data Integrity')",
      "topics": [
        {
          "title": "Topic Name (e.g., 'Standing', 'Pipeline Optimization')",
          "description": "1-2 sentence description of what was covered and the outcome"
        }
      ]
    }
  ]
}

Guidelines:
- Each day must have a concise, descriptive theme that captures the main focus
- Extract 2-5 key topics per day based on what was actually covered
- Topic titles should be short (1-3 words)
- Descriptions should be action-oriented and highlight outcomes, not just activities
- Follow the chronological order of the training
- Be specific — reference actual activities, tools, and outcomes mentioned in the notes
- Do NOT invent content that isn't in the notes`;

    const result = await model.generateContent(prompt, { timeout: LONGEST_SUMMARY });
    const response = await result.response;
    const text = response.text();

    const usageMetadata = response.usageMetadata || {};
    const tokenUsage = {
      inputTokens: usageMetadata.promptTokenCount || null,
      outputTokens: usageMetadata.candidatesTokenCount || null,
      totalTokens: usageMetadata.totalTokenCount || null
    };

    // Parse JSON response
    let jsonText = text.trim();
    if (jsonText.startsWith('```json')) {
      jsonText = jsonText.replace(/```json\n?/g, '').replace(/```\n?$/g, '');
    } else if (jsonText.startsWith('```')) {
      jsonText = jsonText.replace(/```\n?/g, '');
    }

    const jsonMatch = jsonText.match(/\{[\s\S]*\}/);
    if (jsonMatch) {
      jsonText = jsonMatch[0];
    }

    let parsed;
    try {
      parsed = JSON.parse(jsonText);
    } catch (parseError) {
      parsed = { days: [] };
    }

    if (!parsed.days || !Array.isArray(parsed.days)) {
      parsed = { days: [] };
    }

    return {
      learningSummary: parsed.days,
      tokenUsage
    };

  } catch (error) {
    logFailure('[Gemini AI] Learning summary error:', withSdkName(error));
    throw error;
  }
};

/**
 * Test Gemini AI connection
 *
 * @returns {Promise<boolean>}
 */
export const testGeminiConnection = async () => {
  try {
    const genAI = initGemini();
    const model = genAI.getGenerativeModel({ model: AI_MODEL });

    const result = await model.generateContent('Hello, respond with "OK"');
    const response = await result.response;
    const text = response.text();

    return text.includes('OK');
  } catch (error) {
    logFailure('[Gemini AI] Connection test failed:', withSdkName(error));
    return false;
  }
};

export default {
  summarizeSessionNotes,
  generateLearningSummary,
  testGeminiConnection
};
