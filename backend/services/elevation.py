"""Segment elevation profiles for the time estimates: [distance_m, altitude_m] points about every 100 m.

Strava's altitudes come from one rider's device and can be tens of metres off, so swisstopo's
terrain model is used wherever it has heights: Switzerland and some land beyond the border.
"""

import json
import logging
import math

import httpx

logger = logging.getLogger(__name__)

PROFILE_STEP_M = 100.0
# Heights are averaged on a grid of about 25 m, over 6 grid points (150 m) on either side.
GRID_POINTS_PER_STEP = 4
SMOOTHING_GRID_POINTS = 6

SWISSTOPO_PROFILE_URL = "https://api3.geo.admin.ch/rest/services/profile.json"
SWISSTOPO_POINT_SPACING_M = 25.0
SWISSTOPO_MAX_POINTS = 5000
# Rough box around the area with heights. Outside it the coordinate conversion below is not valid.
SWISSTOPO_LAT_RANGE = (44.8, 48.9)
SWISSTOPO_LNG_RANGE = (4.6, 12.0)

# How much more up and down than Strava swisstopo may show: a fixed part plus a share of all climbing.
DETOUR_TOLERANCE_M = 5.0
DETOUR_TOLERANCE_SHARE = 0.02


def build_elevation_profile(distances: object, altitudes: object) -> list[list[float]] | None:
    """Turns a distance/altitude series into points about every 100 m, averaging out height noise.

    The averaging window shrinks towards the ends, so the start and end heights stay exact.
    """
    if not isinstance(distances, list) or not isinstance(altitudes, list) or len(distances) != len(altitudes):
        return None
    points = [
        (float(d), float(a))
        for d, a in zip(distances, altitudes)
        if isinstance(d, (int, float)) and isinstance(a, (int, float))
    ]
    if len(points) < 2:
        return None
    start, end = points[0][0], points[-1][0]
    span = end - start
    if span <= 0:
        return None

    grid = max(1, round(span / PROFILE_STEP_M)) * GRID_POINTS_PER_STEP
    heights: list[float] = []
    j = 0
    for k in range(grid + 1):
        x = start + span * k / grid
        while j < len(points) - 2 and points[j + 1][0] < x:
            j += 1
        (d0, a0), (d1, a1) = points[j], points[j + 1]
        weight = 0.0 if d1 == d0 else min(1.0, max(0.0, (x - d0) / (d1 - d0)))
        heights.append(a0 + weight * (a1 - a0))

    profile: list[list[float]] = []
    for k in range(0, grid + 1, GRID_POINTS_PER_STEP):
        reach = min(SMOOTHING_GRID_POINTS, k, grid - k)
        window = heights[k - reach : k + reach + 1]
        profile.append([round(span * k / grid, 1), round(sum(window) / len(window), 1)])
    return profile


def decode_polyline(polyline: str) -> list[tuple[float, float]]:
    """Decodes an encoded polyline to (lat, lng) pairs. Raises IndexError when it is cut off."""
    coordinates: list[tuple[float, float]] = []
    position = [0, 0]
    index = 0
    while index < len(polyline):
        for axis in range(2):
            shift = value = 0
            while True:
                chunk = ord(polyline[index]) - 63
                index += 1
                value |= (chunk & 0x1F) << shift
                shift += 5
                if chunk < 0x20:
                    break
            position[axis] += ~(value >> 1) if value & 1 else value >> 1
        coordinates.append((position[0] / 1e5, position[1] / 1e5))
    return coordinates


def _to_lv95(lat: float, lng: float) -> tuple[float, float]:
    """Converts WGS84 to Swiss LV95 coordinates with swisstopo's approximation (1 m in Switzerland)."""
    p = (lat * 3600 - 169028.66) / 10000
    q = (lng * 3600 - 26782.5) / 10000
    east = 2600072.37 + 211455.93 * q - 10938.51 * q * p - 0.36 * q * p**2 - 44.54 * q**3
    north = 1200147.07 + 308807.95 * p + 3745.25 * q**2 + 76.63 * p**2 - 194.56 * q**2 * p + 119.79 * p**3
    return round(east, 1), round(north, 1)


async def fetch_swisstopo_profile(client, polyline: object, distance_m: float) -> list[list[float]] | None:
    """Reads a segment's heights from swisstopo. None when the terrain model does not cover all of it."""
    if not isinstance(polyline, str):
        return None
    try:
        coordinates = decode_polyline(polyline)
    except IndexError:
        return None
    (south, north), (west, east) = SWISSTOPO_LAT_RANGE, SWISSTOPO_LNG_RANGE
    if not all(south < lat < north and west < lng < east for lat, lng in coordinates):
        return None
    line = [_to_lv95(lat, lng) for lat, lng in coordinates]
    length = sum(math.dist(a, b) for a, b in zip(line, line[1:]))
    if length <= 0:
        return None

    try:
        response = await client.post(
            SWISSTOPO_PROFILE_URL,
            data={
                "geom": json.dumps({"type": "LineString", "coordinates": line}),
                "sr": "2056",
                "nb_points": str(min(SWISSTOPO_MAX_POINTS, max(2, round(length / SWISSTOPO_POINT_SPACING_M)))),
                "distinct_points": "true",
            },
        )
    except httpx.RequestError as exc:
        logger.warning("Failed to fetch elevation from swisstopo: request_error=%s", exc)
        return None
    # 203 means that the number of points differs from the request, which is normal.
    if response.status_code not in (200, 203):
        logger.warning("Failed to fetch elevation from swisstopo: status=%s", response.status_code)
        return None
    try:
        points = response.json()
        distances = [float(point["dist"]) for point in points]
        altitudes = [float(point["alts"]["COMB"]) for point in points]
    except (ValueError, KeyError, TypeError) as exc:
        logger.warning("Unexpected elevation answer from swisstopo: %r", exc)
        return None

    # Points without a height are left out of the answer, so a gap means missing coverage.
    if max(b - a for a, b in zip([0.0, *distances], [*distances, length])) > PROFILE_STEP_M:
        return None
    scale = distance_m / length if distance_m > 0 else 1.0
    return build_elevation_profile([distance * scale for distance in distances], altitudes)


def _climb_and_detour(profile: list[list[float]]) -> tuple[float, float]:
    """Total up and down of a profile, and the part of it beyond the net height difference."""
    total = sum(abs(b[1] - a[1]) for a, b in zip(profile, profile[1:]))
    return total, total - abs(profile[-1][1] - profile[0][1])


def choose_elevation_profile(
    swisstopo: list[list[float]] | None, strava: list[list[float]] | None
) -> list[list[float]] | None:
    """Prefers swisstopo, except on large bridges and in tunnels.

    The terrain model follows the valley under a bridge and the hill above a tunnel. Both show up
    as a detour in height that Strava's profile does not have.
    """
    if swisstopo is None or strava is None:
        return swisstopo or strava
    strava_climb, strava_detour = _climb_and_detour(strava)
    _, swisstopo_detour = _climb_and_detour(swisstopo)
    if swisstopo_detour - strava_detour > DETOUR_TOLERANCE_M + DETOUR_TOLERANCE_SHARE * strava_climb:
        logger.info("Keeping Strava elevation: swisstopo detour %.0f m, Strava %.0f m", swisstopo_detour, strava_detour)
        return strava
    return swisstopo
