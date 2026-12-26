import { act, fireEvent, render, screen } from "@testing-library/react";
import { useEffect, useState } from "react";
import { UiFeedbackProvider } from "@/components/ui/UiFeedbackProvider";
import { setViewport } from "@/testUtils/viewport";
import Home from "../Home";

jest.mock("@/components/AuthContext", () => ({
  useAuth: () => ({ user: null, token: null, isLoggedIn: false, isLoading: false }),
}));

jest.mock("@/utils/api", () => ({
  fetchSegments: () => Promise.resolve([]),
}));

// Stands in for the map: its button opens and closes the segment details, like tapping a route does.
jest.mock("@/components/home/HomeMapPanel", () => ({
  __esModule: true,
  default: function MockMapPanel({ onSegmentPanelChange }: { onSegmentPanelChange: (open: boolean) => void }) {
    const [open, setOpen] = useState(false);
    useEffect(() => onSegmentPanelChange(open), [open, onSegmentPanelChange]);
    return <button onClick={() => setOpen(!open)}>Tap route</button>;
  },
}));

async function renderHome(width: number, height: number) {
  setViewport(width, height);
  localStorage.setItem("hideLandingInfoScreen", "true");
  await act(async () => {
    render(
      <UiFeedbackProvider>
        <Home />
      </UiFeedbackProvider>
    );
  });
}

const tapRoute = () => fireEvent.click(screen.getByRole("button", { name: "Tap route" }));
const isSidebarOpen = () => screen.queryByRole("button", { name: "Hide sidebar" }) !== null;
const isLogoHidden = () => screen.getByRole("button", { name: "About Where2Watt" }).hasAttribute("inert");

describe("Home", () => {
  it("makes room for the segment details on a phone held sideways", async () => {
    await renderHome(844, 390);
    expect(isSidebarOpen()).toBe(true);

    tapRoute();
    expect(isSidebarOpen()).toBe(false);
    expect(isLogoHidden()).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: "Show sidebar" }));
    expect(isSidebarOpen()).toBe(true);

    tapRoute();
    expect(isLogoHidden()).toBe(false);
  });

  it("keeps the sidebar and the logo next to the segment details on a computer", async () => {
    await renderHome(1280, 800);

    tapRoute();

    expect(isSidebarOpen()).toBe(true);
    expect(isLogoHidden()).toBe(false);
  });

  it("keeps the sidebar open when the phone is turned while the details are open", async () => {
    await renderHome(390, 844);
    if (isSidebarOpen()) fireEvent.click(screen.getByRole("button", { name: "Hide sidebar" }));
    tapRoute();
    fireEvent.click(screen.getByRole("button", { name: "Show sidebar" }));

    setViewport(844, 390);

    expect(isSidebarOpen()).toBe(true);
  });
});
