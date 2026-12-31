/**
 * Makes the trainer schedule's PDF in a worker thread, within one time budget
 * for the logo and the PDF together, and with a cap on the memory it adds
 * (the thread's own limit, and a watch on the process's memory).
 * At the budget the thread is stopped: the caller sends the email without
 * the PDF and says so. The request's own thread is never blocked by drawing.
 *
 * Server only.
 */
import { Worker } from 'worker_threads';

/** Time for the logo and the PDF together, in milliseconds. */
export const PDF_BUDGET_MS = 7000;
/** Most memory the drawing may add to the process, in megabytes. */
export const PDF_MEMORY_MB = 512;
/** How often the memory is looked at while the worker draws, in milliseconds. */
const MEMORY_CHECK_MS = 100;

const failure = (message, code) => Object.assign(new Error(message), { code });

/**
 * The packages the worker thread loads. The build's file trace does not follow the worker's own
 * file, so they are named here, where it looks; only the worker loads them.
 */
export function loadWorkerPackages() {
  return Promise.all([import('@react-pdf/renderer'), import('react')]);
}

/**
 * @param {Object} input
 * @param {Object} input.params - The schedule's values, as for the email (no logo address)
 * @param {string|null} input.logoData - The organization's own logo as data, or null
 * @param {Object} [options] - For tests: another budget, memory cap or worker file
 * @returns {Promise<Buffer>} The PDF; rejects with code PDF_TIMEOUT, PDF_MEMORY or PDF_FAILED
 */
makeSchedulePdf.workerPackages = loadWorkerPackages;

export async function makeSchedulePdf({ params, logoData = null }, { budgetMs = PDF_BUDGET_MS, memoryMb = PDF_MEMORY_MB, workerFile } = {}) {
  // sharp must be loaded by the main thread before a worker thread uses it
  await import('sharp');
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (outcome) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      clearInterval(watch);
      worker.terminate().catch(() => {});
      outcome();
    };
    const options = { workerData: { params, logoData }, resourceLimits: { maxOldGenerationSizeMb: memoryMb } };
    // Written exactly so, the build bundles the worker with everything it imports
    const worker = workerFile ? new Worker(workerFile, options) : new Worker(/* webpackChunkName: "schedule-pdf-worker" */ new URL('./pdfWorker.js', import.meta.url), options);
    const timer = setTimeout(() => finish(() => reject(failure('The PDF took too long', 'PDF_TIMEOUT'))), budgetMs);
    // The thread's own cap does not hold when the process was started with a larger heap
    // (--max-old-space-size): the process's memory is watched as well
    const baseline = process.memoryUsage().rss;
    const watch = setInterval(() => {
      if (process.memoryUsage().rss - baseline > memoryMb * 1024 * 1024) finish(() => reject(failure('The PDF needed too much memory', 'PDF_MEMORY')));
    }, MEMORY_CHECK_MS);
    worker.once('message', (message) => finish(() => (message?.pdf
      ? resolve(Buffer.from(message.pdf))
      : reject(failure('The PDF could not be made', 'PDF_FAILED')))));
    worker.once('error', (error) => finish(() => reject(failure('The PDF could not be made', error?.code === 'ERR_WORKER_OUT_OF_MEMORY' ? 'PDF_MEMORY' : 'PDF_FAILED'))));
    worker.once('exit', () => finish(() => reject(failure('The PDF could not be made', 'PDF_FAILED'))));
  });
}
