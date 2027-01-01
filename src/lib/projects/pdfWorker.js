/**
 * Runs in a worker thread: the trainer schedule's logo and PDF, so that the
 * request's own thread stays free and the work can be stopped at its time
 * limit (see schedulePdfJob.js). Gets the schedule's values and the logo as
 * data; answers with the PDF's bytes, or with the error's kind.
 */
import { kindOf } from '../errors/kindOf.js';
import { parentPort, workerData } from 'node:worker_threads';
import { renderTrainerSchedulePdf } from './trainerSchedulePdf.js';
import { placeableLogo } from './pdfLogo.js';

async function run() {
  try {
    const logoData = workerData.logoData ? await placeableLogo(workerData.logoData) : null;
    const pdf = await renderTrainerSchedulePdf({ ...workerData.params, logoData });
    const bytes = new Uint8Array(pdf.buffer, pdf.byteOffset, pdf.byteLength).slice();
    parentPort.postMessage({ pdf: bytes }, [bytes.buffer]);
  } catch (error) {
    parentPort.postMessage({ failed: kindOf(error, 'Error'), code: typeof error?.code === 'string' ? error.code : undefined });
  }
}

run();
