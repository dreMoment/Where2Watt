/**
 * Reads the home page's shareable query parameters, e.g.
 * `/?power=280&minutes=8&rider=70&bike=8&lat=47.37&lng=8.54&zoom=11`.
 * Documented for agents in `public/llms.txt`; keep the two in step.
 */
export type HomeLink = {
  power?: string;
  minutes?: string;
  riderWeight?: string;
  bikeWeight?: string;
  view?: { latitude: number; longitude: number; zoom: number };
  /** True when the link asks for the interval filter to be on. */
  hasFilter: boolean;
};

const DEFAULT_LINK_ZOOM = 11;

export function parseHomeLink(search: string): HomeLink {
  const params = new URLSearchParams(search);

  // Missing, malformed and out-of-range values are ignored, so the saved value applies instead.
  const read = (name: string, min: number, max: number): number | undefined => {
    const raw = params.get(name)?.trim();
    if (!raw) return undefined;
    const value = Number(raw);
    return value >= min && value <= max ? value : undefined;
  };

  // Ranges match the preference limits in backend/schemas.py.
  const power = read("power", 1, 3000)?.toString();
  const minutes = read("minutes", 0.1, 1440)?.toString();
  const latitude = read("lat", -85, 85);
  const longitude = read("lng", -180, 180);

  return {
    power,
    minutes,
    riderWeight: read("rider", 20, 300)?.toString(),
    bikeWeight: read("bike", 1, 100)?.toString(),
    view:
      latitude !== undefined && longitude !== undefined
        ? { latitude, longitude, zoom: read("zoom", 1, 18) ?? DEFAULT_LINK_ZOOM }
        : undefined,
    hasFilter: power !== undefined || minutes !== undefined,
  };
}

export function readHomeLink(): HomeLink {
  return parseHomeLink(typeof window === "undefined" ? "" : window.location.search);
}
