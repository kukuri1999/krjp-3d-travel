/*
 * Where the tour is, worked out from its `progress`: whole numbers are stops and fractions are the
 * way to the next one. Everything that shows the current stop has to use this, so that the map, the
 * list and the tour bar always agree.
 */

/** Progress this close to a whole number counts as standing on that stop. */
export const TOUR_STOP_EPSILON = 1e-3;

export interface TourStopState {
  /** Clamped progress in [0, Math.max(0, itemCount - 1)]. */
  progress: number;
  /**
   * The primary stop to display, highlight and scroll to: the destination while in transit,
   * otherwise the stop the tour is standing on.
   */
  activeIndex: number;
  /** Stop the current leg started from, or null when stationary on a stop. */
  fromIndex: number | null;
  /** Current leg (0..itemCount - 2) while in transit, or null when stationary. */
  legIndex: number | null;
  /** Fraction [0, 1] along the current leg while in transit, or 0 when stationary. */
  legFraction: number;
  /** True while between two stops (`fromIndex !== null`). */
  isInTransit: boolean;
}

export function getTourStopState(rawProgress: number, itemCount: number): TourStopState {
  const last = Math.max(0, itemCount - 1);
  const progress = Number.isNaN(rawProgress) ? 0 : Math.min(last, Math.max(0, rawProgress));

  const nearest = Math.round(progress);
  if (Math.abs(progress - nearest) <= TOUR_STOP_EPSILON) {
    return {
      progress,
      activeIndex: nearest,
      fromIndex: null,
      legIndex: null,
      legFraction: 0,
      isInTransit: false,
    };
  }

  const legIndex = Math.floor(progress);
  return {
    progress,
    activeIndex: legIndex + 1,
    fromIndex: legIndex,
    legIndex,
    legFraction: progress - legIndex,
    isInTransit: true,
  };
}

/** Progress of the stop after the displayed one. On the way from B to C, that is D. */
export function getNextStepProgress(rawProgress: number, itemCount: number): number {
  const last = Math.max(0, itemCount - 1);
  return Math.min(last, getTourStopState(rawProgress, itemCount).activeIndex + 1);
}

/** Progress of the stop before the displayed one. On the way from B to C, that is B. */
export function getPrevStepProgress(rawProgress: number, itemCount: number): number {
  return Math.max(0, getTourStopState(rawProgress, itemCount).activeIndex - 1);
}
