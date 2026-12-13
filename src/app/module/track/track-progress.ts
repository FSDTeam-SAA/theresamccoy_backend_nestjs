import {
  certificateStatus,
  type CertificateStatus,
} from '../certificate/certificate-validity';

/**
 * Specialization track progress (proposal: "completed courses, badges &
 * specialization tracks"). A track is an ordered list of courses plus an
 * optional capstone assessment. It is derived from certificates, so it can
 * never drift from what the learner actually completed.
 */
export interface TrackStep {
  courseId: string;
  /** Certificate state for this course, or null when never completed. */
  certificate: CertificateStatus | null;
  done: boolean;
}

export interface TrackProgress {
  steps: TrackStep[];
  completedCourses: number;
  totalCourses: number;
  /** Capstone required and not yet approved. */
  capstonePending: boolean;
  percentage: number;
  complete: boolean;
}

export function trackProgress(
  courseIds: string[],
  certificates: Map<string, Date | undefined>,
  capstone: { required: boolean; approved: boolean },
  now: Date,
): TrackProgress {
  const steps = courseIds.map((courseId): TrackStep => {
    if (!certificates.has(courseId))
      return { courseId, certificate: null, done: false };
    const status = certificateStatus(certificates.get(courseId), now);
    // An expired certificate no longer counts toward the track.
    return { courseId, certificate: status, done: status !== 'expired' };
  });
  const completedCourses = steps.filter((s) => s.done).length;
  const capstonePending = capstone.required && !capstone.approved;
  const units = courseIds.length + (capstone.required ? 1 : 0);
  const doneUnits =
    completedCourses + (capstone.required && capstone.approved ? 1 : 0);
  return {
    steps,
    completedCourses,
    totalCourses: courseIds.length,
    capstonePending,
    percentage: units ? Math.round((doneUnits / units) * 100) : 0,
    complete:
      courseIds.length > 0 &&
      completedCourses === courseIds.length &&
      !capstonePending,
  };
}
