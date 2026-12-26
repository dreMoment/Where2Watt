"use client";

import { useState, useMemo, useCallback } from "react";
import { useAuth } from "@/components/AuthContext";
import { useUiFeedback } from "@/components/ui/UiFeedbackProvider";
import HomeMapPanel from "@/components/home/HomeMapPanel";
import HomeOverlays from "@/components/home/HomeOverlays";
import HomeShell from "@/components/home/HomeShell";
import HomeSidebar from "@/components/home/HomeSidebar";
import FilterStatusChip from "@/components/home/FilterStatusChip";
import { useDismissibleMenu } from "@/hooks/useDismissibleMenu";
import { useHomePreferences } from "@/hooks/useHomePreferences";
import { useHomeSegments } from "@/hooks/useHomeSegments";
import { SIDEWAYS_PHONE, useMobileViewport } from "@/hooks/useMobileViewport";
import { filterSegmentsByInterval } from "@/utils/intervals";

export default function Home() {
  const { user, token, isLoggedIn, login, logout, disconnect, isLoading: authLoading } = useAuth();
  const { confirm, showToast } = useUiFeedback();
  const isMobileViewport = useMobileViewport();
  const isSidewaysPhone = useMobileViewport(SIDEWAYS_PHONE);

  const {
    bikeWeightStr,
    closeInfoScreen,
    filterTimeStr,
    filterPowerStr,
    handleBikeWeightChange,
    handleFilterPowerChange,
    handleFilterTimeChange,
    handleWeightChange,
    hideInfoScreenNextTime,
    linkFilterActive,
    openInfoScreen,
    preferencesReady,
    setHideInfoScreenNextTime,
    setSidebarOpen,
    showInfoScreen,
    sidebarOpen,
    weightStr,
  } = useHomePreferences({
    authLoading,
    isLoggedIn,
    token,
    isMobileViewport,
    onPreferencePersistError: () => {
      showToast("Could not persist onboarding preference to your account.", { type: "error" });
    },
  });

  const { error, handleSegmentBlocked, handleSegmentRated, loading, reloadSegments, segments } = useHomeSegments();
  const [showSubmissionContent, setShowSubmissionContent] = useState(false);
  const [focusSegmentId, setFocusSegmentId] = useState<string | null>(null);
  const [focusSegmentNonce, setFocusSegmentNonce] = useState(0);
  const [fitMatchesNonce, setFitMatchesNonce] = useState(0);
  const [segmentPanelOpen, setSegmentPanelOpen] = useState(false);
  const [filterError, setFilterError] = useState<string | null>(null);

  // Filter state
  // Until the user applies or resets the filter, a shared link decides whether it is on.
  const [filterChoice, setIsFiltered] = useState<boolean | null>(null);
  const isFiltered = filterChoice ?? linkFilterActive;
  const [isDisconnecting, setIsDisconnecting] = useState(false);
  const { closeMenu: closeProfileMenu, isOpen: isProfileMenuOpen, menuRef: profileMenuRef, toggleMenu: toggleProfileMenu } =
    useDismissibleMenu<HTMLDivElement>();

  const filteredSegments = useMemo(() => {
    return filterSegmentsByInterval(segments, {
      isFiltered,
      filterPower: filterPowerStr,
      filterTimeMinutes: filterTimeStr,
      riderWeight: weightStr,
      bikeWeight: bikeWeightStr,
    });
  }, [segments, isFiltered, filterPowerStr, filterTimeStr, weightStr, bikeWeightStr]);

  const actorIdLabel = useMemo(() => {
    const actorId = user?.actor_id;
    if (!actorId) {
      return "User: unknown";
    }
    return `User: ${actorId.slice(0, 8)}`;
  }, [user?.actor_id]);

  const handleDisconnect = useCallback(async () => {
    const shouldDisconnect = await confirm({
      title: "Disconnect Strava?",
      description:
        "This will deauthenticate the app connection with Strava and permanently delete all your Where2Watt data. This includes any segments you've submitted, ratings you've made, and reports you've filed. This action cannot be undone.",
      confirmLabel: "Disconnect Strava and Delete Data",
      cancelLabel: "Cancel",
      tone: "danger",
    });
    if (!shouldDisconnect) {
      return;
    }

    setIsDisconnecting(true);
    try {
      await disconnect();
      showToast("Strava disconnected and local account data cleared.", { type: "success" });
    } catch (disconnectError) {
      const errorMessage =
        disconnectError instanceof Error ? disconnectError.message : "Failed to disconnect Strava right now.";
      showToast(errorMessage, { type: "error" });
    } finally {
      setIsDisconnecting(false);
    }
  }, [confirm, disconnect, showToast]);

  const handleExistingSegmentRated = useCallback(
    async (segmentId?: string) => {
      await reloadSegments();
      if (segmentId) {
        setFocusSegmentId(segmentId);
        setFocusSegmentNonce((previous) => previous + 1);
      }
    },
    [reloadSegments]
  );

  const handleSegmentPanelChange = useCallback(
    (open: boolean) => {
      setSegmentPanelOpen(open);
      // Held sideways, a phone has no room for the sidebar next to the details. Read the screen size here, so that
      // turning the phone later does not close a sidebar the user has opened since.
      if (open && window.matchMedia(SIDEWAYS_PHONE).matches) setSidebarOpen(false);
    },
    [setSidebarOpen]
  );

  return (
    <HomeShell
      sidebarOpen={sidebarOpen}
      logoHidden={(isMobileViewport && sidebarOpen) || (isSidewaysPhone && segmentPanelOpen)}
      onToggleSidebar={() => setSidebarOpen((previous) => !previous)}
      filterActive={isFiltered}
      onOpenInfoScreen={openInfoScreen}
    >
      <HomeSidebar
        auth={{
          loading: authLoading,
          isLoggedIn,
          actorIdLabel,
          isDisconnecting,
          isProfileMenuOpen,
          userPresent: Boolean(user),
        }}
        filter={{
          isFiltered,
          matchingSegmentsCount: filteredSegments.length,
          error: filterError,
          totalSegmentsCount: segments.length,
          preferencesReady,
          weightStr,
          bikeWeightStr,
          filterPowerStr,
          filterTimeStr,
        }}
        actions={{
          onApplyFilter: () => {
            if (!(Number(filterPowerStr) > 0) || !(Number(filterTimeStr) > 0)) {
              setFilterError("Enter a power and a minimum time above 0.");
              return;
            }
            setFilterError(null);
            setIsFiltered(true);
            setFitMatchesNonce((previous) => previous + 1);
            // On mobile, show the map, unless nothing matches: then keep the explanation in view.
            const matches = filterSegmentsByInterval(segments, {
              isFiltered: true,
              filterPower: filterPowerStr,
              filterTimeMinutes: filterTimeStr,
              riderWeight: weightStr,
              bikeWeight: bikeWeightStr,
            });
            if (isMobileViewport && matches.length > 0) setSidebarOpen(false);
          },
          onBikeWeightChange: handleBikeWeightChange,
          onDisconnect: () => {
            closeProfileMenu();
            void handleDisconnect();
          },
          onFilterPowerChange: (value: string) => {
            setFilterError(null);
            handleFilterPowerChange(value);
          },
          onFilterTimeChange: (value: string) => {
            setFilterError(null);
            handleFilterTimeChange(value);
          },
          onLogin: login,
          onLogout: () => {
            closeProfileMenu();
            logout();
          },
          onResetFilter: () => {
            setIsFiltered(false);
            setFilterError(null);
          },
          onSubmitSegment: () => setShowSubmissionContent(true),
          onToggleProfileMenu: toggleProfileMenu,
          onWeightChange: handleWeightChange,
        }}
        profileMenuRef={profileMenuRef}
        sidebarOpen={sidebarOpen}
      />

      <section className="absolute inset-0 bg-neutral-100/50" inert={isMobileViewport && sidebarOpen}>
        {isFiltered && !(isMobileViewport && sidebarOpen) && (
          <div
            className={`pointer-events-none absolute inset-x-0 top-[4.25rem] z-30 flex justify-center px-3 ${
              sidebarOpen ? "md:left-[380px]" : ""
            } ${segmentPanelOpen ? (isSidewaysPhone ? "right-[360px]" : "md:right-[400px]") : ""}`}
          >
            <div className="pointer-events-auto min-w-0">
              <FilterStatusChip
                matchingCount={filteredSegments.length}
                totalCount={segments.length}
                power={filterPowerStr}
                minutes={filterTimeStr}
                onReset={() => {
                  setIsFiltered(false);
                  setFilterError(null);
                }}
              />
            </div>
          </div>
        )}

        <HomeMapPanel
          error={error}
          loading={loading}
          totalSegmentsCount={segments.length}
          filteredSegments={filteredSegments}
          riderPower={filterPowerStr}
          riderWeight={weightStr}
          bikeWeight={bikeWeightStr}
          isFiltered={isFiltered}
          filterPower={filterPowerStr}
          filterTime={filterTimeStr}
          onSegmentBlocked={handleSegmentBlocked}
          onSegmentRated={handleSegmentRated}
          focusSegmentId={focusSegmentId}
          focusSegmentNonce={focusSegmentNonce}
          sidebarOpen={sidebarOpen}
          fitMatchesNonce={fitMatchesNonce}
          onSegmentPanelChange={handleSegmentPanelChange}
        />

        <HomeOverlays
          showSubmissionContent={showSubmissionContent}
          showInfoScreen={showInfoScreen}
          hideInfoScreenNextTime={hideInfoScreenNextTime}
          onCloseSubmission={() => setShowSubmissionContent(false)}
          onExistingSegmentRated={handleExistingSegmentRated}
          onHideInfoScreenNextTimeChange={setHideInfoScreenNextTime}
          onContinueInfo={closeInfoScreen}
        />
      </section>

    </HomeShell>
  );
}
