// ==============================|| ATTENDANCE RATE ||============================== //

export const NO_ATTENDANCE_YET = 'No data yet';

/**
 * How many people came, out of those somebody has marked: present and late, of present, late and absent.
 * Sessions still to come ("scheduled"), "not needed" and "excused" don't count.
 * The rate is a whole per cent, or null when nobody is marked yet.
 */
export function attendanceOf({ present = 0, late = 0, absent = 0 } = {}) {
  const came = present + late;
  const marked = came + absent;
  return { came, marked, rate: marked > 0 ? Math.round((came / marked) * 100) : null };
}
