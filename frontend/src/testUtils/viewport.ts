import { act } from "@testing-library/react";

type ChangeListener = (event: { matches: boolean }) => void;

let screen = { width: 1280, height: 800 };
const listeners = new Map<ChangeListener, string>();

function matchesCondition(condition: string): boolean {
  const [, feature, value] = /^\(([a-z-]+): (.+)\)$/.exec(condition) ?? [];
  switch (feature) {
    case "max-width":
      return screen.width <= Number.parseInt(value, 10);
    case "max-height":
      return screen.height <= Number.parseInt(value, 10);
    case "orientation":
      return value === (screen.height >= screen.width ? "portrait" : "landscape");
    default:
      throw new Error(`Media query condition not supported in tests: ${condition}`);
  }
}

function matchesQuery(query: string): boolean {
  return query.split(", ").some((alternative) => alternative.split(" and ").every(matchesCondition));
}

/** Gives jsdom a screen size for media queries. Call it again to turn the phone or resize the window. */
export function setViewport(width: number, height: number) {
  screen = { width, height };
  window.matchMedia = (query: string) =>
    ({
      matches: matchesQuery(query),
      addEventListener: (_type: string, listener: ChangeListener) => listeners.set(listener, query),
      removeEventListener: (_type: string, listener: ChangeListener) => listeners.delete(listener),
    }) as unknown as MediaQueryList;
  // As in a browser, each query sends its own event and React updates the page in between.
  [...listeners].forEach(([listener, query]) => act(() => listener({ matches: matchesQuery(query) })));
}
