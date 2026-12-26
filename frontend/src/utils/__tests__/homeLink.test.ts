import { parseHomeLink } from "@/utils/homeLink";

describe("parseHomeLink", () => {
  it("reads the filter, weights and map view", () => {
    expect(parseHomeLink("?power=280&minutes=8.5&rider=70&bike=8&lat=47.37&lng=8.54&zoom=12")).toEqual({
      power: "280",
      minutes: "8.5",
      riderWeight: "70",
      bikeWeight: "8",
      view: { latitude: 47.37, longitude: 8.54, zoom: 12 },
      hasFilter: true,
    });
  });

  it("leaves the filter and view alone without parameters", () => {
    const link = parseHomeLink("");
    expect(link.hasFilter).toBe(false);
    expect(link.view).toBeUndefined();
  });

  it("ignores malformed and out-of-range values", () => {
    const link = parseHomeLink("?power=abc&minutes=0&rider=5&bike=&lat=&lng=8.54");
    expect(link).toEqual({ hasFilter: false });
  });

  it("needs both coordinates for a view and defaults the zoom", () => {
    expect(parseHomeLink("?lat=47.37").view).toBeUndefined();
    expect(parseHomeLink("?lat=0&lng=0&zoom=99").view).toEqual({ latitude: 0, longitude: 0, zoom: 11 });
  });
});
