import { describe, expect, it } from "vitest";
import { parseDoneStyle, solidInk, SOLID_TEXT } from "./doneStyle";

describe("how a ticked block looks", () => {
  it("is soft unless solid was chosen", () => {
    expect(parseDoneStyle("solid")).toBe("solid");
    expect(parseDoneStyle(null)).toBe("soft");
    expect(parseDoneStyle("bright")).toBe("soft");
  });
  it("solid uses the first version's white text", () => {
    expect(SOLID_TEXT).toBe("#fff");
  });
  it("solid switches to dark text on a light area colour", () => {
    expect(solidInk("#4A6489").text).toBe("#fff");
    expect(solidInk("#7DA477").text).toBe("#2a2622");
  });
});
