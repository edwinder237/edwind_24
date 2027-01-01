import axios from 'axios';
import { planLimitRefused } from './planLimits.js';
import { csrfHeader } from './csrfHeader.js';
import { noteFailure } from './signInTime.js';

const axiosServices = axios.create({
  timeout: 120000, // 2 minutes timeout for slower connections and large imports
  headers: {
    'Content-Type': 'application/json',
  },
});

// ==============================|| AXIOS - FOR MOCK SERVICES ||============================== //

// Only reads are retried. A create or change that timed out or got a 5xx may
// already have been saved by the server, so sending it again could save it twice.
const RETRYABLE_METHODS = ['GET', 'HEAD', 'OPTIONS'];

export function shouldRetry(error) {
  const config = error?.config;
  if (!config) return false;
  const method = (config.method || 'get').toUpperCase();
  if (!RETRYABLE_METHODS.includes(method)) return false;
  if ((config.retryCount || 0) >= (config.maxRetries || 0)) return false;
  return (
    error.code === 'ECONNABORTED' ||
    error.code === 'ETIMEDOUT' ||
    error.code === 'ENOTFOUND' ||
    error.code === 'ECONNRESET' ||
    !error.response ||
    (error.response.status >= 500 && error.response.status < 600)
  );
}

// Request interceptor to add retry logic, CSRF token, and AbortController support
axiosServices.interceptors.request.use(
  (config) => {
    // Add retry configuration
    config.retryCount = config.retryCount || 0;
    config.maxRetries = 2; // Retry up to 2 times

    // Add request timestamp for debugging
    config.requestStartTime = Date.now();

    // Attach CSRF token for state-changing requests
    Object.assign(config.headers, csrfHeader(config.method || 'get'));

    return config;
  },
  (error) => Promise.reject(error)
);

axiosServices.interceptors.response.use(
  (response) => {
    return response;
  },
  async (error) => {
    const config = error.config;

    // Retry reads only, on a timeout, network error or 5xx, up to maxRetries
    if (shouldRetry(error)) {
      config.retryCount += 1;

      // Exponential backoff: wait longer for each retry
      const delay = Math.pow(2, config.retryCount) * 1000; // 2s, 4s, 8s...
      await new Promise(resolve => setTimeout(resolve, delay));

      return axiosServices(config);
    }

    if (config && !axios.isCancel(error)) noteFailure(config.url, config.method, error.response?.status);

    // Intercept resource limit / feature-not-available errors and show global dialog
    await planLimitRefused(error.response?.status, error.response?.data);

    return Promise.reject((error.response && error.response.data) || 'Network error occurred');
  }
);

export default axiosServices;
