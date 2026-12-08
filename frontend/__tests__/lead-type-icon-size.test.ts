import { describe, expect, it } from "vitest";
import { leadTypeIconSizeError, svgDimensions } from "@/lib/lead-temperature-rules";

describe("leadTypeIconSizeError", () => {
  it("accepts square icons of 64 px or more", () => {
    expect(leadTypeIconSizeError(64, 64)).toBeNull();
    expect(leadTypeIconSizeError(512, 512)).toBeNull();
    expect(leadTypeIconSizeError(120, 100)).toBeNull(); // nearly square
  });

  it("refuses wide or tall images, like a 150×50 logo", () => {
    expect(leadTypeIconSizeError(150, 50)).toMatch(/square.*150×50/);
    expect(leadTypeIconSizeError(50, 150)).toMatch(/square/);
  });

  it("refuses tiny images", () => {
    expect(leadTypeIconSizeError(32, 32)).toMatch(/too small/);
  });

  it("lets small square SVGs through (they scale)", () => {
    expect(leadTypeIconSizeError(24, 24, { vector: true })).toBeNull();
    expect(leadTypeIconSizeError(150, 50, { vector: true })).toMatch(/square/);
  });

  it("lets an unknown size through", () => {
    expect(leadTypeIconSizeError(0, 0)).toBeNull();
  });
});

describe("svgDimensions", () => {
  it("reads width/height attributes", () => {
    expect(svgDimensions('<svg xmlns="x" width="150" height="50px"></svg>')).toEqual([150, 50]);
  });

  it("falls back to the viewBox", () => {
    expect(svgDimensions('<svg viewBox="0 0 24 24"><path/></svg>')).toEqual([24, 24]);
    expect(svgDimensions('<svg width="100%" viewBox="0,0,300,100"></svg>')).toEqual([300, 100]);
  });

  it("returns [0, 0] when the size can't be told", () => {
    expect(svgDimensions("<svg></svg>")).toEqual([0, 0]);
    expect(svgDimensions("not an svg")).toEqual([0, 0]);
  });
});
