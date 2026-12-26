import { act, renderHook, waitFor } from "@testing-library/react";
import { useHomePreferences } from "@/hooks/useHomePreferences";
import { useMobileViewport } from "@/hooks/useMobileViewport";
import { setViewport } from "@/testUtils/viewport";
import { fetchUserPreferences, updateUserPreferences } from "@/utils/api";

jest.mock("@/utils/api", () => ({
  fetchUserPreferences: jest.fn(),
  updateUserPreferences: jest.fn(),
}));

const onPreferencePersistError = () => {};

function renderLoggedIn() {
  return renderHook(() =>
    useHomePreferences({
      authLoading: false,
      isLoggedIn: true,
      token: "token-1",
      isMobileViewport: useMobileViewport(),
      onPreferencePersistError,
    })
  );
}

function saveOnAccount(hideInfoScreen: boolean) {
  jest.mocked(fetchUserPreferences).mockResolvedValue({
    rider_weight_kg: 70,
    bike_weight_kg: 8,
    interval_filter_power_watts: 280,
    interval_filter_minutes: 10,
    hide_info_screen: hideInfoScreen,
  });
}

describe("useHomePreferences", () => {
  beforeEach(() => {
    localStorage.clear();
    jest.clearAllMocks();
  });

  it("keeps the welcome window closed and typed values in place when a logged-in user turns the phone", async () => {
    setViewport(390, 844);
    saveOnAccount(false);
    const { result } = renderLoggedIn();
    await waitFor(() => expect(result.current.weightStr).toBe("70"));
    expect(result.current.showInfoScreen).toBe(true);

    await act(() => result.current.closeInfoScreen());
    act(() => result.current.handleWeightChange("68"));
    setViewport(844, 390);
    setViewport(390, 844);
    await act(async () => {}); // let a repeated request finish

    expect(result.current.showInfoScreen).toBe(false);
    expect(result.current.weightStr).toBe("68");
    expect(result.current.sidebarOpen).toBe(false);
    expect(updateUserPreferences).toHaveBeenCalledWith("token-1", { hide_info_screen: false });
  });

  it.each([
    { device: "a phone", width: 390, height: 844, sidebarOpen: false },
    { device: "a computer", width: 1280, height: 800, sidebarOpen: true },
  ])("starts with the sidebar open: $sidebarOpen on $device once the saved settings arrive", async ({ width, height, sidebarOpen }) => {
    setViewport(width, height);
    saveOnAccount(true);
    const { result } = renderLoggedIn();
    await waitFor(() => expect(result.current.weightStr).toBe("70"));

    expect(result.current.showInfoScreen).toBe(false);
    expect(result.current.sidebarOpen).toBe(sidebarOpen);
  });
});
