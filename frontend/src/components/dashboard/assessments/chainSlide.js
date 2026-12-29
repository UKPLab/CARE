/**
 * The chain of scoring options is centred, so adding or removing one moves everything in it sideways. This lets the
 * elements glide to their new places instead of jumping there; new ones fade in once the others have made room.
 *
 * `left` is animated, not `transform`: a transform would give each box its own stacking context, and its connector
 * would then be drawn over the ring of the box before it.
 *
 * @author Eyad Mohamed
 */

const DURATION_MS = 220;

/**
 * Call before the list is rendered again; call the returned function once it is.
 *
 * @param {Element|undefined} chain - Row with the label, the scrolling line of boxes and the add button; the same
 *   element before and after is one that moved
 * @returns {() => void}
 */
export function slideFrom(chain) {
  const elements = () => [...(chain?.querySelectorAll(".scoring-label, .scoring-box, .scoring-add") ?? [])];
  const before = new Map(elements().map((element) => [element, element.getBoundingClientRect().left]));
  return () => {
    const box = chain?.querySelector(".scoring-line");
    // a line long enough to scroll fills the width, so nothing is re-centred
    if (!box?.animate || box.scrollWidth > box.clientWidth || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
      return;
    }
    // boxes still on their way to the new place must not be clipped or bring up a scrollbar
    box.style.overflow = "visible";
    const running = elements().map((element) => element.animate(
      before.has(element)
        ? [{ left: `${before.get(element) - element.getBoundingClientRect().left}px` }, { left: "0px" }]
        : [{ opacity: 0 }, { opacity: 0, offset: 0.5 }, { opacity: 1 }],
      { duration: DURATION_MS, easing: "ease" },
    ));
    Promise.allSettled(running.map((animation) => animation.finished)).then(() => {
      box.style.overflow = "";
    });
  };
}
