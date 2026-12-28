import { describe, expect, it } from "vitest";
import { readTemplate } from "./template-node";
import { maxDiscMm, printerErrors, printerFromGcode, printerParams } from "./printer";
import { patchNozzle } from "./template";
import { DEFAULT_PARAMS, maxDiscOnBed, validate, withOverrides } from "../record/layout";

// Shaped like a two nozzle printer: a 350x320 bed where the left nozzle cannot reach the right
// 25 mm and the right nozzle cannot reach the left 25 mm. The numbers are illustrative, not
// copied from a real H2D profile.
const twoNozzle = [
  "; printer_model = Bambu Lab H2D",
  "; nozzle_diameter = 0.4,0.2",
  "; printable_area = 0x0,350x0,350x320,0x320",
  "; extruder_printable_area = 0x0,325x0,325x320,0x320;25x0,350x0,350x320,25x320",
  "; bed_exclude_area = ",
].join("\n");

describe("printerFromGcode", () => {
  it("reads the P1S template that ships with the repository", () => {
    const info = printerFromGcode(readTemplate("templates/bambu-p1s-0.4.gcode.3mf").gcode)!;
    expect(info.model).toBe("Bambu Lab P1S");
    expect(info.area).toEqual([0, 0, 256, 256]);
    expect(info.excludeAreas).toEqual([[0, 0, 18, 28]]);
    expect(info.nozzlesMm).toEqual([0.4]);
    expect(maxDiscMm(info)).toBe(250);
    // The P1S gives exactly the defaults the engine was developed with.
    const p = printerParams(info);
    expect([p.centerX, p.centerY]).toEqual([DEFAULT_PARAMS.centerX, DEFAULT_PARAMS.centerY]);
    expect(validate(withOverrides(DEFAULT_PARAMS, p))).toEqual([]);
  });

  it("narrows a two nozzle bed to where both nozzles reach and centres the disc there", () => {
    const info = printerFromGcode(twoNozzle)!;
    expect(info.area).toEqual([25, 0, 325, 320]);
    expect(info.nozzlesMm).toEqual([0.4, 0.2]);
    expect(info.excludeAreas).toEqual([]);
    const p = printerParams(info);
    expect([p.centerX, p.centerY]).toEqual([175, 160]);
    expect(maxDiscMm(info)).toBe(294);
    expect(maxDiscOnBed(withOverrides(DEFAULT_PARAMS, p))).toBe(294);
  });

  it("caps a large bed at a 12 inch record", () => {
    const info = printerFromGcode("; printable_area = 0x0,400x0,400x400,0x400")!;
    expect(maxDiscMm(info)).toBe(302);
    const p = withOverrides(DEFAULT_PARAMS, { ...printerParams(info), diameterMm: 300, outerGrooveR: 147 });
    expect(validate(p)).toEqual([]);
    expect(validate(withOverrides(p, { diameterMm: 320, outerGrooveR: 157 })).join(" ")).toMatch(/12 inch/);
  });

  it("returns null without a printable area", () => {
    expect(printerFromGcode("G28\n")).toBeNull();
  });
});

describe("printerErrors", () => {
  const info = printerFromGcode(twoNozzle)!;
  const p = withOverrides(DEFAULT_PARAMS, printerParams(info));

  it("refuses the P1S AMS toolchange on another printer, allows the manual pause", () => {
    expect(printerErrors(withOverrides(p, { colorChange: true, amsSlot: 1 }), info).join(" ")).toMatch(/--color-change/);
    expect(printerErrors(withOverrides(p, { colorChange: true }), info)).toEqual([]);
    const p1s = printerFromGcode(readTemplate("templates/bambu-p1s-0.4.gcode.3mf").gcode)!;
    expect(printerErrors(withOverrides(DEFAULT_PARAMS, { colorChange: true, amsSlot: 1 }), p1s)).toEqual([]);
  });

  it("asks for a template sliced on the requested nozzle when there are two", () => {
    expect(printerErrors(withOverrides(p, { nozzleMm: 0.2 }), info)).toEqual([]);
    expect(printerErrors(withOverrides(p, { nozzleMm: 0.6 }), info).join(" ")).toMatch(/Slice the template again/);
  });
});

describe("patchNozzle", () => {
  it("rewrites a single nozzle, keeps a per nozzle list as the template declared it", () => {
    expect(patchNozzle("; nozzle_diameter = 0.4\n", 0.2, 0.08)).toBe("; nozzle_diameter = 0.2\n");
    expect(patchNozzle("; nozzle_diameter = 0.4,0.2\n", 0.2, 0.08)).toBe("; nozzle_diameter = 0.4,0.2\n");
  });
});
