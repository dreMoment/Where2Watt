import { useCallback, useSyncExternalStore } from "react";

/** A phone held sideways. Tablets and computers are higher than this. */
export const SIDEWAYS_PHONE = "(orientation: landscape) and (max-height: 500px)";

/**
 * Whether a media query matches, by default the one for phones. Turning a phone changes several queries, each with
 * its own event. Reading them all on every render keeps a component from being drawn with only some of them changed.
 */
export function useMobileViewport(query = "(max-width: 768px)") {
  const subscribe = useCallback(
    (onChange: () => void) => {
      const mediaQueryList = window.matchMedia(query);
      mediaQueryList.addEventListener("change", onChange);
      return () => mediaQueryList.removeEventListener("change", onChange);
    },
    [query]
  );

  return useSyncExternalStore(
    subscribe,
    () => window.matchMedia(query).matches,
    () => false
  );
}
