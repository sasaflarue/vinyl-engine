// The printer, as the template describes it. Bambu Studio writes the whole printer profile into
// the G-code header as "; key = value" lines, so the bed size, the reach of each nozzle and the
// installed nozzles come from the user's own sliced file instead of being assumed.
import { MAX_DISC_MM, type RecordParams, type Rect } from "../record/layout";

export type PrinterInfo = {
  model: string;
  /** Where the disc may go: the printable area, narrowed to what every nozzle can reach. */
  area: Rect;
  excludeAreas: Rect[];
  /** One entry per extruder, as declared by the template (the H2D has two). */
  nozzlesMm: number[];
};

/** The bed the engine was developed on, and the one the AMS toolchange moves are copied from. */
const P1S_AREA: Rect = [0, 0, 256, 256];

function setting(gcode: string, key: string): string | null {
  const m = new RegExp(`^; ${key} = (.*)$`, "m").exec(gcode);
  return m ? m[1].trim() : null;
}

/** "0x0,256x0,256x256,0x256" to the bounding rectangle of those points. */
function polygonRect(s: string): Rect | null {
  const pts = s.split(",").map((pt) => pt.trim().split("x").map(Number));
  if (pts.length < 3 || pts.some((pt) => pt.length !== 2 || pt.some((v) => !Number.isFinite(v)))) return null;
  const xs = pts.map((pt) => pt[0]), ys = pts.map((pt) => pt[1]);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}

/** Several polygons, one per extruder, are joined with ";" in the header. */
function polygonRects(s: string | null): Rect[] {
  if (!s) return [];
  return s.split(";").map(polygonRect).filter((r): r is Rect => r !== null);
}

function intersect(a: Rect, b: Rect): Rect {
  return [Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.min(a[2], b[2]), Math.min(a[3], b[3])];
}

/** Reads the printer from a template's G-code. Returns null when the header has no printable area. */
export function printerFromGcode(gcode: string): PrinterInfo | null {
  const bed = polygonRect(setting(gcode, "printable_area") ?? "");
  if (!bed) return null;
  // On a two nozzle printer neither nozzle reaches the whole bed. The disc goes where both reach,
  // so it does not matter which one the template was sliced with.
  const area = polygonRects(setting(gcode, "extruder_printable_area")).reduce(intersect, bed);
  const nozzlesMm = (setting(gcode, "nozzle_diameter") ?? "").split(",").map(Number).filter((n) => n > 0);
  return {
    model: setting(gcode, "printer_model") ?? "?",
    area,
    excludeAreas: polygonRects(setting(gcode, "bed_exclude_area")),
    nozzlesMm,
  };
}

/** The bed area and centre for this printer, to merge into the disc parameters. */
export function printerParams(info: PrinterInfo): Pick<RecordParams, "bedArea" | "bedExcludeAreas" | "centerX" | "centerY"> {
  const [x0, y0, x1, y1] = info.area;
  return { bedArea: info.area, bedExcludeAreas: info.excludeAreas, centerX: (x0 + x1) / 2, centerY: (y0 + y1) / 2 };
}

/** The largest disc this printer can print, with 3 mm to spare at the edge of its area. */
export function maxDiscMm(info: PrinterInfo): number {
  const [x0, y0, x1, y1] = info.area;
  return Math.min(MAX_DISC_MM, Math.floor(Math.min(x1 - x0, y1 - y0) - 6));
}

/** Reasons this template cannot print these parameters; empty when it can. */
export function printerErrors(p: RecordParams, info: PrinterInfo): string[] {
  const e: string[] = [];
  const singleP1S = info.nozzlesMm.length <= 1 && info.area.every((v, i) => v === P1S_AREA[i]);
  if (p.colorChange && p.amsSlot > 0 && !singleP1S) {
    e.push(`--ams-slot moves the head to the P1S purge chute, which is elsewhere on a ${info.model}. Use --color-change for a manual swap instead`);
  }
  // With one nozzle the header is rewritten to match --nozzle. With two the engine cannot tell
  // which one the template prints with, so the template has to have been sliced for it already.
  if (info.nozzlesMm.length > 1 && !info.nozzlesMm.some((n) => Math.abs(n - p.nozzleMm) < 0.001)) {
    e.push(`the template declares nozzles ${info.nozzlesMm.join(" and ")} mm, none of them ${p.nozzleMm} mm. Slice the template again on the ${p.nozzleMm} mm nozzle`);
  }
  return e;
}
