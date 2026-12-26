import { useCallback, useEffect, useMemo, useState } from "react";
import { fetchUserPreferences, updateUserPreferences } from "@/utils/api";
import { usePreferenceSync } from "@/hooks/usePreferenceSync";
import { readHomeLink } from "@/utils/homeLink";

const HIDE_INFO_SCREEN_STORAGE_KEY = "hideLandingInfoScreen";
const RIDER_WEIGHT_STORAGE_KEY = "riderWeight";
const BIKE_WEIGHT_STORAGE_KEY = "bikeWeight";
const PLANNED_POWER_STORAGE_KEY = "plannedPower";
const INTERVAL_FILTER_TIME_STORAGE_KEY = "intervalFilterTime";
interface UseHomePreferencesParams {
  authLoading: boolean;
  isLoggedIn: boolean;
  token: string | null;
  isMobileViewport: boolean;
  onPreferencePersistError?: () => void;
}

export function useHomePreferences({
  authLoading,
  isLoggedIn,
  token,
  isMobileViewport,
  onPreferencePersistError,
}: UseHomePreferencesParams) {
  // Keep the server and first client render identical; browser preferences are applied after hydration.
  const [preferencesReady, setPreferencesReady] = useState(false);
  const [weightStr, setWeightStr] = useState("");
  const [bikeWeightStr, setBikeWeightStr] = useState("");
  const [filterPowerStr, setFilterPowerStr] = useState("");
  const [filterTimeStr, setFilterTimeStr] = useState("");
  const [hideInfoScreenNextTime, setHideInfoScreenNextTime] = useState(false);
  const [showInfoScreen, setShowInfoScreen] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [preferencesHydrated, setPreferencesHydrated] = useState(false);
  const [linkFilterActive, setLinkFilterActive] = useState(false);

  useEffect(() => {
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled) return;
      const link = readHomeLink();
      const hideInfoScreen = localStorage.getItem(HIDE_INFO_SCREEN_STORAGE_KEY) === "true";
      // A filter link should land on its results, not on the intro.
      const shouldShowInfoScreen = !hideInfoScreen && !link.hasFilter;
      const isMobile = window.matchMedia("(max-width: 768px)").matches;
      setWeightStr(link.riderWeight ?? localStorage.getItem(RIDER_WEIGHT_STORAGE_KEY) ?? "75");
      setBikeWeightStr(link.bikeWeight ?? localStorage.getItem(BIKE_WEIGHT_STORAGE_KEY) ?? "9");
      setFilterPowerStr(link.power ?? localStorage.getItem(PLANNED_POWER_STORAGE_KEY) ?? "250");
      setFilterTimeStr(link.minutes ?? localStorage.getItem(INTERVAL_FILTER_TIME_STORAGE_KEY) ?? "5");
      setLinkFilterActive(link.hasFilter);
      setHideInfoScreenNextTime(hideInfoScreen);
      setShowInfoScreen(shouldShowInfoScreen);
      setSidebarOpen(!isMobile && !shouldShowInfoScreen);
      setPreferencesReady(true);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // Canonical payload used by debounced preference syncing.
  const preferencePayload = useMemo(() => {
    const riderWeight = Number.parseFloat(weightStr);
    const bikeWeight = Number.parseFloat(bikeWeightStr);
    const intervalFilterPower = Number.parseFloat(filterPowerStr);
    const intervalFilterMinutes = Number.parseFloat(filterTimeStr);

    return {
      rider_weight_kg: Number.isFinite(riderWeight) ? riderWeight : 75,
      bike_weight_kg: Number.isFinite(bikeWeight) ? bikeWeight : 9,
      interval_filter_power_watts: Number.isFinite(intervalFilterPower) ? intervalFilterPower : 250,
      interval_filter_minutes: Number.isFinite(intervalFilterMinutes) ? intervalFilterMinutes : 5,
    };
  }, [bikeWeightStr, filterPowerStr, filterTimeStr, weightStr]);

  const { setPersistedSnapshot } = usePreferenceSync({
    enabled: !authLoading && isLoggedIn && preferencesHydrated,
    token,
    payload: preferencePayload,
    persist: updateUserPreferences,
    onNonRateLimitError: onPreferencePersistError,
  });

  useEffect(() => {
    if (authLoading || !isLoggedIn || !token) {
      return;
    }

    let cancelled = false;

    // Logged-in users override local defaults with server preferences for cross-device consistency.
    fetchUserPreferences(token)
      .then((preferences) => {
        if (cancelled) {
          return;
        }

        const riderWeight = String(preferences.rider_weight_kg ?? 75);
        const bikeWeight = String(preferences.bike_weight_kg ?? 9);
        const plannedPower = String(preferences.interval_filter_power_watts ?? 250);
        const filterTime = String(preferences.interval_filter_minutes ?? 5);

        // Values from the link win for this visit but are not saved to the account.
        const link = readHomeLink();
        const shownRiderWeight = link.riderWeight ?? riderWeight;
        const shownBikeWeight = link.bikeWeight ?? bikeWeight;
        const shownPower = link.power ?? plannedPower;
        const shownTime = link.minutes ?? filterTime;

        setWeightStr(shownRiderWeight);
        setBikeWeightStr(shownBikeWeight);
        setFilterPowerStr(shownPower);
        setFilterTimeStr(shownTime);
        setHideInfoScreenNextTime(preferences.hide_info_screen);

        localStorage.setItem(RIDER_WEIGHT_STORAGE_KEY, riderWeight);
        localStorage.setItem(BIKE_WEIGHT_STORAGE_KEY, bikeWeight);
        localStorage.setItem(PLANNED_POWER_STORAGE_KEY, plannedPower);
        localStorage.setItem(INTERVAL_FILTER_TIME_STORAGE_KEY, filterTime);

        const shouldShowInfoScreen = !preferences.hide_info_screen && !link.hasFilter;
        setShowInfoScreen(shouldShowInfoScreen);
        // Read the screen size here: as a dependency, turning the phone would load the saved settings again.
        const isMobile = window.matchMedia("(max-width: 768px)").matches;
        setSidebarOpen((previous) => (isMobile ? previous : !shouldShowInfoScreen));
        setPersistedSnapshot(
          JSON.stringify({
            rider_weight_kg: Number.parseFloat(shownRiderWeight),
            bike_weight_kg: Number.parseFloat(shownBikeWeight),
            interval_filter_power_watts: Number.parseFloat(shownPower),
            interval_filter_minutes: Number.parseFloat(shownTime),
          })
        );
        setPreferencesHydrated(true);
      })
      .catch((preferenceError) => {
        console.error("Failed to fetch user preferences:", preferenceError);
        setPreferencesHydrated(true);
      });

    return () => {
      cancelled = true;
    };
  }, [authLoading, isLoggedIn, token, setPersistedSnapshot]);

  // Each input writes to state + localStorage so anonymous sessions still preserve values.
  const handleWeightChange = useCallback((nextWeight: string) => {
    setWeightStr(nextWeight);
    localStorage.setItem(RIDER_WEIGHT_STORAGE_KEY, nextWeight);
  }, []);

  const handleBikeWeightChange = useCallback((nextBikeWeight: string) => {
    setBikeWeightStr(nextBikeWeight);
    localStorage.setItem(BIKE_WEIGHT_STORAGE_KEY, nextBikeWeight);
  }, []);

  const handleFilterPowerChange = useCallback((nextPower: string) => {
    setFilterPowerStr(nextPower);
    localStorage.setItem(PLANNED_POWER_STORAGE_KEY, nextPower);
  }, []);

  const handleFilterTimeChange = useCallback((nextFilterTime: string) => {
    setFilterTimeStr(nextFilterTime);
    localStorage.setItem(INTERVAL_FILTER_TIME_STORAGE_KEY, nextFilterTime);
  }, []);

  const closeInfoScreen = useCallback(async () => {
    // Persist onboarding-dismiss preference locally and remotely when authenticated.
    localStorage.setItem(HIDE_INFO_SCREEN_STORAGE_KEY, hideInfoScreenNextTime ? "true" : "false");

    if (isLoggedIn && token) {
      try {
        await updateUserPreferences(token, { hide_info_screen: hideInfoScreenNextTime });
      } catch (preferenceError) {
        console.error("Failed to update user preferences:", preferenceError);
        onPreferencePersistError?.();
      }
    }

    setShowInfoScreen(false);
    if (!isMobileViewport) {
      setSidebarOpen(true);
    }
  }, [hideInfoScreenNextTime, isLoggedIn, token, isMobileViewport, onPreferencePersistError]);

  const openInfoScreen = useCallback(() => {
    setShowInfoScreen(true);
    setSidebarOpen(false);
  }, []);

  return {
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
  };
}
