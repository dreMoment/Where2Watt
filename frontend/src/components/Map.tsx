"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import Map, { Popup, Source, Layer, NavigationControl } from "react-map-gl/maplibre";
import type { MapRef } from "react-map-gl/maplibre";
import SegmentCard from "./SegmentCard";
import CommunityRatingsPanel from "./CommunityRatingsPanel";
import SegmentElevationProfile from "./SegmentElevationProfile";
import { SIDEWAYS_PHONE, useMobileViewport } from "@/hooks/useMobileViewport";
import { decodePolyline } from "@/utils/polyline";
import { readHomeLink } from "@/utils/homeLink";
import type { ExploreCandidate, Segment, SegmentAverageRatings } from "@/types";
import {
  createIntervalProfile,
  estimateSegmentDurationSeconds,
  formatDuration,
  getIntervalMarginRatio,
  parseIntervalMinutes,
} from "@/utils/intervals";

interface MapProps {
  segments: Segment[];
  riderPower?: string;
  riderWeight?: string;
  bikeWeight?: string;
  isFiltered?: boolean;
  filterPower?: string;
  filterTime?: string;
  onSegmentBlocked?: (segmentId: string, report: { blocked: boolean }) => void;
  onSegmentRated?: (segmentId: string, rating: { ratings_count: number; average_ratings: SegmentAverageRatings }) => void;
  focusSegmentId?: string;
  focusSegmentNonce?: number;
  autoSelectFocusedSegment?: boolean;
  persistViewport?: boolean;
  communityRatingsInitiallyFolded?: boolean;
  showCommunityRatings?: boolean;
  elevationProfileAsPopup?: boolean;
  segmentDetailsAsTopLeftOverlay?: boolean;
  showSegmentReportAction?: boolean;
  exploreCandidates?: ExploreCandidate[];
  /** Whether the home sidebar currently covers the left of the map (desktop). */
  sidebarOpen?: boolean;
  /** Bumped when the user applies a filter; frames the matching segments. */
  fitMatchesNonce?: number;
  /** Reports whether the docked segment details panel is open. */
  onSegmentPanelChange?: (open: boolean) => void;
}

const MAP_VIEWPORT_STORAGE_KEY = "where2watt:lastMapViewport";
const TERRAIN_SOURCE_ID = "terrain-source";
const TERRAIN_EXAGGERATION = 2;
// Custom options replace MapLibre's defaults, so its own link and the collapsible layout are repeated here.
// swisstopo provides the heights behind the elevation profiles and estimated times and requires a credit.
const ATTRIBUTION_OPTIONS = {
  compact: true,
  customAttribution: [
    '<a href="https://maplibre.org/" target="_blank">MapLibre</a>',
    'Elevation © <a href="https://www.swisstopo.admin.ch/" target="_blank">swisstopo</a>',
  ],
};

type MapViewport = {
  longitude: number;
  latitude: number;
  zoom: number;
  bearing: number;
  pitch: number;
};

function ElevationProfilePopup({ segment }: { segment: Segment }) {
  const [isFolded, setIsFolded] = useState(false);

  return (
    <div className="rounded-xl border border-neutral-200 bg-white/95 p-3 shadow-lg backdrop-blur-sm">
      <div className={`${isFolded ? "" : "mb-2"} flex items-start justify-between gap-2`}>
        <div className="flex min-w-0 flex-col gap-0.5">
          <span className="text-xs font-bold uppercase tracking-widest text-neutral-600">Elevation profile</span>
          <span className="truncate text-sm font-semibold text-neutral-800">{segment.name}</span>
        </div>
        <button
          type="button"
          onClick={() => setIsFolded((previous) => !previous)}
          aria-label={isFolded ? "Expand elevation profile" : "Fold elevation profile"}
          title={isFolded ? "Expand elevation profile" : "Fold elevation profile"}
          className="inline-flex shrink-0 rounded-md border border-neutral-200 bg-white px-2 py-0.5 text-[11px] font-semibold text-neutral-600 transition-colors hover:bg-neutral-100"
        >
          {isFolded ? "Show" : "Hide"}
        </button>
      </div>
      {!isFolded ? <SegmentElevationProfile profile={segment.elevation_profile} showHeader={false} /> : null}
    </div>
  );
}

const DEFAULT_VIEWPORT: MapViewport = {
  longitude: 8.5417,
  latitude: 47.3769,
  zoom: 11,
  bearing: 0,
  pitch: 0,
};

// Frame the segments unless the link or a previous visit already sets the view.
function shouldFitOnLoad(): boolean {
  const link = readHomeLink();
  if (link.view) return false;
  return link.hasFilter || !hasSavedViewport();
}

function hasSavedViewport(): boolean {
  try {
    return typeof window !== "undefined" && localStorage.getItem(MAP_VIEWPORT_STORAGE_KEY) !== null;
  } catch {
    return false;
  }
}

function getSegmentsBounds(segments: Segment[]): [[number, number], [number, number]] | null {
  let minLng = Infinity;
  let minLat = Infinity;
  let maxLng = -Infinity;
  let maxLat = -Infinity;
  for (const segment of segments) {
    if (!segment.polyline) continue;
    for (const [lng, lat] of decodePolyline(segment.polyline)) {
      if (lng < minLng) minLng = lng;
      if (lng > maxLng) maxLng = lng;
      if (lat < minLat) minLat = lat;
      if (lat > maxLat) maxLat = lat;
    }
  }
  if (!Number.isFinite(minLng)) return null;
  return [
    [minLng, minLat],
    [maxLng, maxLat],
  ];
}

/**
 * Moves the map to a segment. MapLibre keeps the ground height of the place a move starts from
 * (maplibre-gl-js#8514), which can push a route in the mountains out of view. So it gets the route's height first.
 */
function moveToSegment(map: MapRef, segment: Segment, options: Parameters<MapRef["fitBounds"]>[1]) {
  const bounds = getSegmentsBounds([segment]);
  if (!bounds) return;
  const heights = (segment.elevation_profile ?? []).map(([, height]) => height);
  if (heights.length > 0) {
    map.setCenterElevation(((Math.min(...heights) + Math.max(...heights)) / 2) * TERRAIN_EXAGGERATION);
  }
  map.fitBounds(bounds, options);
}

function getInitialViewport(): MapViewport {
  if (typeof window === "undefined") {
    return DEFAULT_VIEWPORT;
  }

  const linkView = readHomeLink().view;
  if (linkView) {
    return { ...DEFAULT_VIEWPORT, ...linkView };
  }

  try {
    const raw = localStorage.getItem(MAP_VIEWPORT_STORAGE_KEY);
    if (!raw) {
      return DEFAULT_VIEWPORT;
    }
    const parsed = JSON.parse(raw) as Partial<MapViewport>;
    if (
      typeof parsed.longitude !== "number" ||
      typeof parsed.latitude !== "number" ||
      typeof parsed.zoom !== "number" ||
      typeof parsed.bearing !== "number" ||
      typeof parsed.pitch !== "number"
    ) {
      return DEFAULT_VIEWPORT;
    }
    return {
      longitude: parsed.longitude,
      latitude: parsed.latitude,
      zoom: parsed.zoom,
      bearing: parsed.bearing,
      pitch: parsed.pitch,
    };
  } catch {
    return DEFAULT_VIEWPORT;
  }
}

/**
 * Returns a color between orange (#f97316) and green (#16a34a)
 * based on how much margin a segment has above the target interval time.
 * ratio = segmentTime / targetTime (can be < 1.0 since filter allows 5% below).
 * ratio <= 1.05 → orange (tight, within ±5% of target)
 * ratio >= 1.25 → green  (plenty of margin)
 * In between  → interpolated via HSL hue
 */
function getMarginColor(ratio: number): string {
  const TIGHT = 1.05;
  const PLENTY = 1.25;
  const t = Math.min(1, Math.max(0, (ratio - TIGHT) / (PLENTY - TIGHT)));
  // Orange (hue 25) when only just long enough → green (hue 135) with plenty of room.
  const hue = 25 + t * (135 - 25);
  return `hsl(${hue}, 65%, 45%)`;
}

export default function InteractiveMap({
  segments,
  riderPower,
  riderWeight,
  bikeWeight,
  isFiltered,
  filterPower,
  filterTime,
  onSegmentBlocked,
  onSegmentRated,
  focusSegmentId,
  focusSegmentNonce,
  autoSelectFocusedSegment = false,
  persistViewport = true,
  communityRatingsInitiallyFolded = false,
  showCommunityRatings = true,
  elevationProfileAsPopup = false,
  segmentDetailsAsTopLeftOverlay = false,
  showSegmentReportAction = true,
  exploreCandidates = [],
  sidebarOpen = false,
  fitMatchesNonce = 0,
  onSegmentPanelChange,
}: MapProps) {
  const initialFocusedSegment =
    autoSelectFocusedSegment && focusSegmentId
      ? segments.find((segment) => segment.id === focusSegmentId) ?? null
      : null;
  const initialFocusedCoordinate =
    initialFocusedSegment?.polyline ? decodePolyline(initialFocusedSegment.polyline)[0] ?? null : null;

  const [selectedSegment, setSelectedSegment] = useState<Segment | null>(initialFocusedSegment);
  const [panelHasMoreBelow, setPanelHasMoreBelow] = useState(false);
  const segmentPanelRef = useRef<HTMLElement | null>(null);
  const updatePanelHasMoreBelow = (panel: HTMLElement | null) => {
    if (!panel) return;
    setPanelHasMoreBelow(panel.scrollTop + panel.clientHeight < panel.scrollHeight - 8);
  };
  const [selectedCandidate, setSelectedCandidate] = useState<ExploreCandidate | null>(null);
  const [clickedCoordinate, setClickedCoordinate] = useState<[number, number] | null>(initialFocusedCoordinate);
  const [hoveredSegment, setHoveredSegment] = useState<Segment | null>(null);
  const [hoveredCoordinate, setHoveredCoordinate] = useState<[number, number] | null>(null);
  const [cursor, setCursor] = useState("grab");
  const [isMapLoaded, setIsMapLoaded] = useState(false);
  const [initialViewport] = useState<MapViewport>(() => getInitialViewport());
  const mapRef = useRef<MapRef | null>(null);
  const lastFocusRequestRef = useRef<string | null>(null);
  const shouldFitSegmentsRef = useRef<boolean>(persistViewport && shouldFitOnLoad());

  const isMobileViewport = useMobileViewport();
  const isUpright = useMobileViewport("(orientation: portrait)");
  const isSidewaysPhone = useMobileViewport(SIDEWAYS_PHONE);
  // Small screens show the details in a sheet from below. A phone held sideways is too low for that: there the home
  // page shows them along the right edge, and the preview window in its card.
  const detailsFromBelow = isMobileViewport && !isSidewaysPhone;
  const detailsAsOverlay = segmentDetailsAsTopLeftOverlay && !detailsFromBelow;
  // The preview window's separate chart box needs a large screen. On phones the chart moves into the details.
  const isPhone = useMobileViewport("(max-width: 768px), (max-height: 600px)");
  const profileAsPopup = elevationProfileAsPopup && !isPhone;

  const filteredSegments = segments;

  // Pre-compute interval margin colors for each segment when filter is active
  const filterProfile = useMemo(
    () => createIntervalProfile(filterPower, riderWeight, bikeWeight),
    [filterPower, riderWeight, bikeWeight]
  );
  const targetMinutes = parseIntervalMinutes(filterTime);

  const hoverProfile = useMemo(
    () => createIntervalProfile(riderPower ?? "250", riderWeight ?? "75", bikeWeight ?? "9"),
    [riderPower, riderWeight, bikeWeight]
  );

  const hoverEstimatedTimeSeconds = useMemo(() => {
    if (!hoveredSegment || !hoverProfile) return null;
    return estimateSegmentDurationSeconds(hoveredSegment, hoverProfile);
  }, [hoveredSegment, hoverProfile]);

  const segmentColors = useMemo(() => {
    if (!isFiltered || !filterProfile || !targetMinutes) return {};
    const colors: Record<string, string> = {};
    filteredSegments.forEach((seg, idx) => {
      const key = seg.id || String(idx);
      const ratio = getIntervalMarginRatio(seg, filterProfile, targetMinutes);
      if (!ratio) return;
      colors[key] = getMarginColor(ratio);
    });
    return colors;
  }, [filteredSegments, isFiltered, filterProfile, targetMinutes]);

  // We use Carto Light (Voyager) as a free vector tile source that looks similar to the previous leaflet map
  const mapStyle = "https://basemaps.cartocdn.com/gl/voyager-gl-style/style.json";

  const interactiveLayerIds = useMemo(() => [
    ...filteredSegments.map((s, idx) => `route-hit-${s.id || idx}`),
    ...exploreCandidates.map((candidate) => `candidate-hit-${candidate.id}`),
  ], [filteredSegments, exploreCandidates]);

  // On a first visit or from a filter link, frame the shown segments once they are loaded.
  useEffect(() => {
    if (!shouldFitSegmentsRef.current || !isMapLoaded || !mapRef.current || focusSegmentId) return;
    const bounds = getSegmentsBounds(filteredSegments);
    if (!bounds) return;
    shouldFitSegmentsRef.current = false;
    const padding = isMobileViewport
      ? { top: 80, bottom: 48, left: 56, right: 56 }
      : { top: 96, bottom: 64, left: 440, right: 96 }; // leave room for the sidebar, open by default on desktop
    mapRef.current.fitBounds(bounds, { padding, maxZoom: 12, duration: 0 });
  }, [filteredSegments, isMapLoaded, isMobileViewport, focusSegmentId]);

  // Margins that keep a route clear of what lies on top of the map: header, filter summary, sidebar, details, chart.
  const getRoutePadding = (map: MapRef, detailsOpen = true) => {
    if (detailsAsOverlay) {
      return { top: 48, bottom: profileAsPopup ? 320 : 64, left: 400, right: 96 };
    }
    const top = segmentDetailsAsTopLeftOverlay ? 32 : isFiltered ? 128 : 96; // the preview window has no header
    if (detailsFromBelow) {
      return detailsOpen
        ? { top, bottom: Math.round(map.getContainer().clientHeight * 0.62) + 24, left: 32, right: 32 }
        : { top, bottom: 128, left: 56, right: 56 };
    }
    if (isSidewaysPhone) {
      const sidebarBeside = sidebarOpen && !isMobileViewport && !detailsOpen; // the details close the sidebar
      return { top, bottom: 64, left: sidebarBeside ? 380 + 48 : 56, right: detailsOpen ? 360 + 24 : 56 };
    }
    return {
      top,
      bottom: detailsOpen ? 64 : 96,
      left: sidebarOpen ? 380 + 48 : 96,
      right: detailsOpen ? 420 : 96,
    };
  };

  // Frame the selected route in the part of the map the details leave visible.
  const fitSegmentIntoVisibleArea = (segment: Segment) => {
    const map = mapRef.current;
    if (!map) return;
    moveToSegment(map, segment, { padding: getRoutePadding(map), maxZoom: 14, duration: 600 });
  };

  // After "Apply Filter", frame the matching segments in the area the sidebar leaves visible.
  const lastFitMatchesNonceRef = useRef(fitMatchesNonce);
  useEffect(() => {
    if (fitMatchesNonce === lastFitMatchesNonceRef.current || !isMapLoaded || !mapRef.current) return;
    lastFitMatchesNonceRef.current = fitMatchesNonce;
    const bounds = getSegmentsBounds(filteredSegments);
    if (!bounds) return;
    const panelOpen = Boolean(selectedSegment) && !detailsAsOverlay;
    const mapHeight = mapRef.current.getContainer().clientHeight;
    const padding = isSidewaysPhone
      ? getRoutePadding(mapRef.current, panelOpen)
      : isMobileViewport
        ? { top: 128, bottom: panelOpen ? Math.round(mapHeight * 0.62) + 24 : 48, left: 56, right: 56 }
        : { top: 128, bottom: 64, left: sidebarOpen ? 380 + 64 : 96, right: panelOpen ? 420 : 96 };
    mapRef.current.fitBounds(bounds, { padding, maxZoom: 13, duration: 600 });
    // Only re-run when the user applies a filter.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fitMatchesNonce, isMapLoaded]);

  // Re-frame the selected route when the desktop sidebar opens or closes over it.
  const previousSidebarOpenRef = useRef(sidebarOpen);
  useEffect(() => {
    if (previousSidebarOpenRef.current === sidebarOpen) return;
    previousSidebarOpenRef.current = sidebarOpen;
    if (selectedSegment && !isMobileViewport && !detailsAsOverlay) {
      fitSegmentIntoVisibleArea(selectedSegment);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sidebarOpen]);

  // Turning a phone or tablet moves the details to another side of the map, so frame the route again.
  useEffect(() => {
    const segment = selectedSegment ?? initialFocusedSegment;
    if (!isMapLoaded || !segment) return;
    mapRef.current?.resize(); // the map does not know its new size yet
    fitSegmentIntoVisibleArea(segment);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isUpright, isMobileViewport]);

  const closeSelectedSegment = () => {
    setSelectedSegment(null);
    setClickedCoordinate(null);
    setHoveredSegment(null);
    setHoveredCoordinate(null);
  };

  const handleSelectedSegmentBlocked = (segmentId: string, report: { blocked: boolean }) => {
    onSegmentBlocked?.(segmentId, report);
    setSelectedSegment((previous) => {
      if (!previous || previous.id !== segmentId) return previous;
      return { ...previous, blocked: report.blocked };
    });
  };

  const handleSelectedSegmentRated = (
    segmentId: string,
    rating: { ratings_count: number; average_ratings: SegmentAverageRatings }
  ) => {
    onSegmentRated?.(segmentId, rating);
    setSelectedSegment((previous) => {
      if (!previous || previous.id !== segmentId) return previous;
      return { ...previous, ratings_count: rating.ratings_count, average_ratings: rating.average_ratings };
    });
  };

  // Home: segment details live in a docked panel (a sheet on phones, a floating panel on desktop).
  const showSegmentPanel = Boolean(selectedSegment) && !detailsAsOverlay;

  // Show the bottom fade only while there is more panel content below; content grows as data loads.
  useEffect(() => {
    const panel = segmentPanelRef.current;
    if (!showSegmentPanel || !panel || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => updatePanelHasMoreBelow(panel));
    observer.observe(panel);
    Array.from(panel.children).forEach((child) => observer.observe(child));
    return () => observer.disconnect();
  }, [showSegmentPanel, selectedSegment?.id]);

  useEffect(() => {
    onSegmentPanelChange?.(showSegmentPanel);
  }, [showSegmentPanel, onSegmentPanelChange]);

  // Close the details when a filter hides the selected segment.
  useEffect(() => {
    if (!selectedSegment) return;
    if (filteredSegments.some((segment) => segment.id === selectedSegment.id)) return;
    closeSelectedSegment();
  }, [filteredSegments, selectedSegment]);

  // Move to the segment another part of the page asks for: the previewed one, or one that was submitted again.
  useEffect(() => {
    const map = mapRef.current;
    if (!isMapLoaded || !map || !focusSegmentId) return;

    const focusRequestKey = `${focusSegmentId}:${focusSegmentNonce ?? 0}`;
    if (focusRequestKey === lastFocusRequestRef.current) return;

    const focusSegment = filteredSegments.find((segment) => segment.id === focusSegmentId);
    if (!focusSegment?.polyline) return;
    lastFocusRequestRef.current = focusRequestKey;

    const padding = getRoutePadding(map, Boolean(selectedSegment));
    moveToSegment(map, focusSegment, { padding, maxZoom: 15, duration: 1200, essential: true });
    // Only re-run for a new request.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusSegmentId, focusSegmentNonce, filteredSegments, isMapLoaded]);

  return (
    <div
      className={`h-full w-full shadow-lg overflow-hidden relative ${
        // Keep the map credits beside the details.
        showSegmentPanel && isSidewaysPhone ? "[&_.maplibregl-ctrl-bottom-right]:right-[360px]!" : ""
      }`}
    >
      <Map
        ref={mapRef}
        initialViewState={{
          longitude: initialViewport.longitude,
          latitude: initialViewport.latitude,
          zoom: initialViewport.zoom,
          bearing: initialViewport.bearing,
          pitch: initialViewport.pitch,
        }}
        maxPitch={85}
        attributionControl={ATTRIBUTION_OPTIONS}
        terrain={{ source: TERRAIN_SOURCE_ID, exaggeration: TERRAIN_EXAGGERATION }}
        mapStyle={mapStyle}
        style={{ width: "100%", height: "100%" }}
        onLoad={() => setIsMapLoaded(true)}
        interactiveLayerIds={interactiveLayerIds}
        onClick={(e) => {
          if (e.features && e.features.length > 0) {
            const featureId = e.features[0].properties?.id;
            const candidate = exploreCandidates.find((item) => item.id === featureId);
            if (candidate) {
              setSelectedCandidate(candidate);
              setSelectedSegment(null);
              return;
            }
            const clickedSegment = filteredSegments.find(s => s.id === featureId);
            if (clickedSegment) {
              setSelectedCandidate(null);
              setSelectedSegment(clickedSegment);
              setHoveredSegment(null);
              setHoveredCoordinate(null);
              if (e.lngLat) {
                setClickedCoordinate([e.lngLat.lng, e.lngLat.lat]);
              }
              if (!detailsAsOverlay) {
                fitSegmentIntoVisibleArea(clickedSegment);
              }
              return;
            }
          }
          setSelectedSegment(null);
          setSelectedCandidate(null);
          setClickedCoordinate(null);
        }}
        onMouseEnter={() => setCursor("pointer")}
        onMouseMove={(e) => {
          // Touch devices emit a mousemove on tap; hover tooltips only make sense with a pointer.
          if (window.matchMedia?.("(hover: none)").matches) return;
          if (e.features && e.features.length > 0) {
            const featureId = e.features[0].properties?.id;
            const matchedSegment = filteredSegments.find((segment) => String(segment.id) === String(featureId));

            if (matchedSegment && e.lngLat) {
              setHoveredSegment(matchedSegment);
              setHoveredCoordinate([e.lngLat.lng, e.lngLat.lat]);
              return;
            }
          }

          setHoveredSegment(null);
          setHoveredCoordinate(null);
        }}
        onMouseLeave={() => {
          setCursor("grab");
          setHoveredSegment(null);
          setHoveredCoordinate(null);
        }}
        onMoveEnd={(event) => {
          if (!persistViewport) return;
          const { longitude, latitude, zoom, bearing, pitch } = event.viewState;
          localStorage.setItem(
            MAP_VIEWPORT_STORAGE_KEY,
            JSON.stringify({ longitude, latitude, zoom, bearing, pitch })
          );
        }}
        cursor={cursor}
      >
        <Source
          id={TERRAIN_SOURCE_ID}
          type="raster-dem"
          tiles={["https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png"]}
          encoding="terrarium"
          tileSize={256}
          maxzoom={14}
        />

        {/* Keep the controls in the corner and clear of the sheet on phones. */}
        {!((isMobileViewport || isSidewaysPhone) && showSegmentPanel) && (
          <NavigationControl
            position="bottom-right"
            visualizePitch={true}
            style={{ marginRight: 10 }}
          />
        )}

        {exploreCandidates.map((candidate) => {
          const data = { type: "Feature" as const, properties: { id: candidate.id }, geometry: { type: "LineString" as const, coordinates: candidate.coordinates } };
          const selected = selectedCandidate?.id === candidate.id;
          return (
            <Source key={candidate.id} id={`candidate-${candidate.id}`} type="geojson" data={data}>
              <Layer id={`candidate-hit-${candidate.id}`} type="line" layout={{ "line-join": "round", "line-cap": "round" }} paint={{ "line-color": "#000", "line-opacity": 0.01, "line-width": 18 }} />
              <Layer id={`candidate-line-${candidate.id}`} type="line" layout={{ "line-join": "round", "line-cap": "round" }} paint={{ "line-color": selected ? "#047857" : "#10b981", "line-width": selected ? 6 : 4, "line-opacity": 0.85, "line-dasharray": [2, 1] }} />
            </Source>
          );
        })}

        {filteredSegments.map((segment, idx) => {
          if (!segment.polyline) return null;

          const coordinates = decodePolyline(segment.polyline);
          const geojsonData = {
            type: "Feature" as const,
            properties: { id: segment.id },
            geometry: {
              type: "LineString" as const,
              coordinates
            }
          };

          const isSelected = selectedSegment?.id === segment.id;
          const segKey = segment.id || String(idx);
          const isBlocked = segment.blocked === true;
          const defaultColor = (isFiltered && segmentColors[segKey]) ? segmentColors[segKey] : "#D81B60";
          const lineColor = isSelected ? "#880E4F" : defaultColor;
          const lineWidth = isSelected ? 6 : 3.5;
          const lineOpacity = isBlocked ? 0.3 : 0.8;

          const startCoord = coordinates.length > 0 ? coordinates[0] : null;

          return (
            <React.Fragment key={`segment-group-${segment.id || idx}`}>
              <Source id={`source-${segment.id || idx}`} type="geojson" data={geojsonData}>
                <Layer
                  id={`route-hit-${segment.id || idx}`}
                  type="line"
                  layout={{
                    "line-join": "round",
                    "line-cap": "round"
                  }}
                  paint={{
                    "line-color": "#000000",
                    // Slightly above zero keeps the layer pickable while remaining visually invisible.
                    "line-opacity": 0.01,
                    "line-width": isSelected ? 20 : 16
                  }}
                />
                <Layer
                  id={`route-casing-${segment.id || idx}`}
                  type="line"
                  layout={{
                    "line-join": "round",
                    "line-cap": "round"
                  }}
                  paint={{
                    "line-color": "#ffffff",
                    "line-width": ["interpolate", ["linear"], ["zoom"], 9, lineWidth + 5, 13, lineWidth + 3],
                    "line-opacity": lineOpacity
                  }}
                />
                <Layer
                  id={`route-${segment.id || idx}`}
                  type="line"
                  layout={{
                    "line-join": "round",
                    "line-cap": "round"
                  }}
                  paint={{
                    "line-color": lineColor,
                    "line-width": ["interpolate", ["linear"], ["zoom"], 9, lineWidth + 2, 13, lineWidth],
                    "line-opacity": lineOpacity
                  }}
                />
              </Source>
              {startCoord && (
                <Source id={`start-source-${segment.id || idx}`} type="geojson" data={{
                  type: "Feature",
                  geometry: { type: "Point", coordinates: startCoord },
                  properties: {}
                }}>
                  <Layer
                    id={`start-layer-${segment.id || idx}`}
                    type="circle"
                    paint={{
                      "circle-radius": isSelected ? 6 : 4.5,
                      "circle-stroke-color": "#ffffff",
                      "circle-color": isBlocked ? "rgba(22, 163, 74, 0.3)" : "rgba(22, 163, 74, 1.0)", // transparent green if blocked
                      "circle-stroke-width": 2,
                    }}
                  />
                </Source>
              )}
            </React.Fragment>
          );
        })}

        {hoveredSegment && hoveredCoordinate && selectedSegment?.id !== hoveredSegment.id && (
          <Popup
            longitude={hoveredCoordinate[0]}
            latitude={hoveredCoordinate[1]}
            anchor="bottom"
            offset={[0, -8]}
            closeButton={false}
            closeOnClick={false}
            className="hover-segment-popup z-20"
            maxWidth="220px"
          >
            <div className="rounded-lg border border-neutral-200 bg-white/95 px-2.5 py-1.5 text-xs text-neutral-800 shadow-sm backdrop-blur-sm">
              <div className="mb-0.5 max-w-[200px] truncate text-sm font-semibold text-neutral-900">{hoveredSegment.name}</div>
              <div className="flex items-center justify-between gap-3">
                <span className="text-neutral-600">Est. time</span>
                <span className="font-semibold text-neutral-800">{formatDuration(hoverEstimatedTimeSeconds)}</span>
              </div>
              {isFiltered && targetMinutes && typeof hoverEstimatedTimeSeconds === "number" && (
                <div className="flex items-center justify-between gap-3">
                  <span className="text-neutral-600">vs. target</span>
                  <span className="font-semibold text-neutral-800">
                    {hoverEstimatedTimeSeconds >= targetMinutes * 60 ? "+" : "−"}
                    {formatDuration(Math.abs(hoverEstimatedTimeSeconds - targetMinutes * 60))}
                  </span>
                </div>
              )}
              <div className="flex items-center justify-between gap-3">
                <span className="text-neutral-600">Avg rating</span>
                <span className="font-semibold text-neutral-800">
                  {typeof hoveredSegment.average_ratings?.overall_quality === "number"
                    ? `${(Math.round((hoveredSegment.average_ratings.overall_quality / 2) * 10) / 10).toFixed(1)} / 5`
                    : "No ratings"}
                </span>
              </div>
              
            </div>
          </Popup>
        )}

        {selectedCandidate && (
          <Popup longitude={selectedCandidate.coordinates[0][0]} latitude={selectedCandidate.coordinates[0][1]} anchor="bottom" closeOnClick={false} onClose={() => setSelectedCandidate(null)} maxWidth="310px">
            <div className="p-1 text-sm text-neutral-800">
              <div className="text-[10px] font-bold uppercase tracking-wider text-emerald-700">Potential Strava segment · Category {selectedCandidate.climb_category_description ?? selectedCandidate.climb_category}</div>
              <h3 className="mt-1 text-base font-black">{selectedCandidate.name}</h3>
              <div className="mt-2 flex flex-wrap gap-2 text-xs"><span className="rounded bg-neutral-100 px-2 py-1">{selectedCandidate.distance_km} km</span><span className="rounded bg-neutral-100 px-2 py-1">{Math.round(selectedCandidate.elevation_difference_m)} m elevation</span><span className="rounded bg-neutral-100 px-2 py-1">{selectedCandidate.average_grade_pct}% avg</span></div>
              <p className="mt-2 text-xs leading-relaxed text-neutral-600">Automatically discovered and not yet community-approved. Check the segment before riding.</p>
              <a href={selectedCandidate.strava_url} target="_blank" rel="noreferrer" className="mt-3 inline-block text-xs font-bold text-emerald-700 hover:underline">View on Strava ↗</a>
            </div>
          </Popup>
        )}

      </Map>
      {selectedSegment && detailsAsOverlay && (
        <div className="pointer-events-auto absolute left-4 top-4 z-20 max-h-[calc(100%-2rem)] w-[350px] overflow-y-auto rounded-xl border border-neutral-200 bg-white/95 p-4 shadow-lg backdrop-blur-sm">
          <SegmentCard
            segment={selectedSegment}
            riderPower={riderPower}
            riderWeight={riderWeight}
            bikeWeight={bikeWeight}
            clickedCoordinate={clickedCoordinate}
            showElevationProfile={!profileAsPopup}
            showReportAction={showSegmentReportAction}
            onSegmentBlocked={handleSelectedSegmentBlocked}
            onClose={closeSelectedSegment}
          />
        </div>
      )}
      {showSegmentPanel && selectedSegment && (
        <section
          ref={segmentPanelRef}
          onScroll={(event) => updatePanelHasMoreBelow(event.currentTarget)}
          aria-label={`Segment details: ${selectedSegment.name}`}
          className={`pointer-events-auto absolute z-40 overflow-y-auto overscroll-contain bg-white ${
            detailsFromBelow
              ? "inset-x-0 bottom-0 max-h-[62%] rounded-t-2xl border-t border-neutral-200 px-4 pt-4 pb-[max(2rem,calc(env(safe-area-inset-bottom)+1.25rem))] shadow-[0_-12px_32px_-12px_rgba(0,0,0,0.25)]"
              : isSidewaysPhone
                ? "inset-y-0 right-0 w-[360px] rounded-l-2xl border-l border-neutral-200 px-5 pb-5 pt-3 shadow-xl"
                : "right-3 top-[4.25rem] max-h-[calc(100%-13.75rem)] w-[380px] rounded-2xl border border-neutral-200 p-5 shadow-xl"
          }${selectedSegment.blocked ? " ring-2 ring-red-600" : ""}`}
        >
          <SegmentCard
            segment={selectedSegment}
            riderPower={riderPower}
            riderWeight={riderWeight}
            bikeWeight={bikeWeight}
            clickedCoordinate={clickedCoordinate}
            showElevationProfile={!profileAsPopup}
            showReportAction={showSegmentReportAction}
            onSegmentBlocked={handleSelectedSegmentBlocked}
            onClose={closeSelectedSegment}
            stickyHeader
            compact={!detailsFromBelow}
          />
          {showCommunityRatings && (
            <div className={`border-t border-neutral-100 ${detailsFromBelow ? "mt-4 pt-4" : "mt-2 pt-2"}`}>
              <CommunityRatingsPanel
                segment={selectedSegment}
                embedded
                onSegmentRated={handleSelectedSegmentRated}
              />
            </div>
          )}
          {panelHasMoreBelow && (
            <div
              className={`pointer-events-none sticky h-8 bg-gradient-to-t from-white to-transparent ${
                detailsFromBelow ? "-bottom-8 -mx-4 -mb-8" : "-bottom-5 -mx-5 -mb-5"
              }`}
              aria-hidden="true"
            />
          )}
        </section>
      )}
      {selectedSegment && profileAsPopup && (
        <div className="pointer-events-auto absolute bottom-12 right-20 z-20 w-[380px]">
          <ElevationProfilePopup
            key={selectedSegment.id || selectedSegment.strava_id || selectedSegment.name}
            segment={selectedSegment}
          />
        </div>
      )}
      {showCommunityRatings && selectedSegment && !showSegmentPanel && (
        <div className="pointer-events-auto absolute bottom-9 right-3 z-20">
          <CommunityRatingsPanel
            segment={selectedSegment}
            initiallyFolded={communityRatingsInitiallyFolded}
            onSegmentRated={handleSelectedSegmentRated}
          />
        </div>
      )}
    </div>
  );
}
