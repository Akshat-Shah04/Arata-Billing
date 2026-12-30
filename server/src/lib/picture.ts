import type PDFDocument from "pdfkit";

type Doc = InstanceType<typeof PDFDocument>;

/** A logo made of shapes instead of pixels, so it is sharp at every size: the screen shows the SVG, a PDF draws the shapes. */
export interface Shapes {
  box: [x: number, y: number, width: number, height: number];
  paths: { fill: string; d: string }[];
}

export interface Picture {
  data: Buffer;
  shapes?: Shapes | null;
}

/**
 * Reads the simple SVG files that come with an edition: a viewBox and filled paths, nothing else. Anything more (scripts,
 * styles, links) makes it null, so such a file is never used. Uploaded SVG files are refused before they get here.
 */
export function readShapes(svg: string): Shapes | null {
  const box = /^\s*<svg\b[^>]*\bviewBox="([-\d. ]+)"[^>]*>/.exec(svg);
  const numbers = box?.[1].trim().split(/\s+/).map(Number) ?? [];
  if (!box || numbers.length !== 4 || numbers.some(Number.isNaN) || numbers[2] <= 0 || numbers[3] <= 0) return null;
  const paths: Shapes["paths"] = [];
  const rest = svg.slice(box[0].length).replace(/<path fill="(#[0-9a-f]{6})" fill-rule="evenodd" d="([-MLHVCZ\d. ]+)"\/>/g, (_all, fill: string, d: string) => {
    paths.push({ fill, d });
    return "";
  });
  return paths.length && rest.trim() === "</svg>" ? { box: numbers as Shapes["box"], paths } : null;
}

export function pictureSize(doc: Doc, p: Picture): { width: number; height: number } {
  if (p.shapes) return { width: p.shapes.box[2], height: p.shapes.box[3] };
  return (doc as unknown as { openImage(b: Buffer): { width: number; height: number } }).openImage(p.data);
}

/** Draws the picture with its top left corner at x, y. */
export function drawPicture(doc: Doc, p: Picture, x: number, y: number, width: number): void {
  if (!p.shapes) {
    doc.image(p.data, x, y, { width });
    return;
  }
  const { box, paths } = p.shapes;
  doc.save();
  doc.translate(x, y).scale(width / box[2]).translate(-box[0], -box[1]);
  for (const s of paths) doc.path(s.d).fill(s.fill, "even-odd");
  doc.restore();
}
