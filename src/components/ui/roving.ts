/**
 * Arrow-key navigation for horizontal roving-tabindex widgets (tabs, segmented controls, radio
 * cards laid out in a row). Arrow keys follow the visual direction: in a right-to-left page
 * ArrowLeft moves to the next item (spec §2 rule 9).
 */

/**
 * Index of the item to focus after `key`, or null when the key does not navigate.
 * ArrowRight / ArrowLeft move forward / back (swapped in RTL) and wrap; Home / End jump to the ends.
 * `index` < 0 (nothing focused yet) starts from the first or last item.
 */
export function nextRovingIndex(index: number, count: number, key: string, rtl: boolean): number | null {
  if (count <= 0) return null;
  const forward = rtl ? "ArrowLeft" : "ArrowRight";
  const backward = rtl ? "ArrowRight" : "ArrowLeft";
  switch (key) {
    case forward:
      return index < 0 ? 0 : (index + 1) % count;
    case backward:
      return index < 0 ? count - 1 : (index - 1 + count) % count;
    case "Home":
      return 0;
    case "End":
      return count - 1;
    default:
      return null;
  }
}
