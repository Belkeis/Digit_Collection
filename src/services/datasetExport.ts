import { downloadZip } from "client-zip";
import type { AdminSample, ImageKind, SampleFilters } from "./adminService";

// -------- CSV (pure, unit-tested) ------------------------------------------------------------

const BASE_COLUMNS = ["sample_id", "digit_label", "challenge_type", "collection_method", "writer_id", "selected_character", "dominant_hand", "writing_hand", "created_at", "review_status", "image_width", "image_height"] as const;

export interface ZipNames { image: string; original: string }

/** RFC 4180 quoting, plus a leading apostrophe on values a spreadsheet would treat as a formula. */
export function csvCell(value: unknown): string {
  let s = value === null || value === undefined ? "" : String(value);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export const extOf = (path: string) => path.split(".").pop()!.toLowerCase();

/** Top-level folder: photographed paper samples -> "pictures", on-screen drawings -> "handwritten". */
export const methodFolder = (s: AdminSample) => (s.method === "paper" ? "pictures" : "handwritten");
/** pictures/<digit>/<id>.<ext>  or  handwritten/<digit>/<id>.<ext> */
export const zipImageName = (s: AdminSample) => `${methodFolder(s)}/${s.digit}/${s.id}.${extOf(s.croppedPath)}`;
/** The full photograph sits next to its crop: pictures/<digit>/<id>_original.<ext> */
export const zipOriginalName = (s: AdminSample) => (s.originalPath ? `${methodFolder(s)}/${s.digit}/${s.id}_original.${extOf(s.originalPath)}` : "");

/**
 * Metadata only: no names, no contact details, no locations. `writer_id` is a random per-session id.
 * `zip: false` lists storage paths; `zip: true` lists the file names inside the archive.
 */
export function buildCsv(samples: AdminSample[], opts: { zip: boolean; includeOriginals?: boolean }): string {
  const extra = opts.zip
    ? ["image_file", ...(opts.includeOriginals ? ["original_file"] : [])]
    : ["cropped_image_path", "original_image_path"];
  const lines = [[...BASE_COLUMNS, ...extra].join(",")];
  for (const s of samples) {
    const base = [s.id, s.digit, s.challenge, s.method, s.writerId, s.character, s.dominantHand, s.writingHand, s.createdAt, s.status, s.width, s.height];
    const tail = opts.zip
      ? [zipImageName(s), ...(opts.includeOriginals ? [zipOriginalName(s)] : [])]
      : [s.croppedPath, s.originalPath];
    lines.push([...base, ...tail].map(csvCell).join(","));
  }
  return lines.join("\n") + "\n";
}

// -------- Fetching rows --------------------------------------------------------------------

export type PageFetcher = (filters: SampleFilters) => Promise<{ items: AdminSample[]; total: number }>;

export type ExportScope = "all" | "approved";

/** Every sample matching the filters (all pages). `approved` keeps only reviewed-and-accepted ones. */
export async function fetchExportSamples(filters: SampleFilters, fetchPage: PageFetcher, scope: ExportScope = "all", pageSize = 100): Promise<AdminSample[]> {
  const byId = new Map<string, AdminSample>();
  for (let page = 1; ; page++) {
    const { items, total } = await fetchPage({ ...filters, status: scope === "approved" ? "approved" : undefined, sort: "oldest", page, pageSize });
    for (const it of items) byId.set(it.id, it);
    if (items.length === 0 || page * pageSize >= total) break;
  }
  return [...byId.values()];
}

/** Kept for existing callers: approved samples only. */
export const fetchApprovedSamples = (filters: SampleFilters, fetchPage: PageFetcher, pageSize = 100) => fetchExportSamples(filters, fetchPage, "approved", pageSize);

// -------- ZIP (streamed) -------------------------------------------------------------------

export interface ZipDeps {
  signUrls: (type: ImageKind, paths: string[]) => Promise<Map<string, string>>;
  fetchImage: (url: string) => Promise<Response>;
  /** Preferred: download with the admin session. Falls back to signed URLs if it fails. */
  download?: (type: ImageKind, path: string) => Promise<Blob>;
}

/** Filled in while the archive streams, so the UI can say exactly what was and was not exported. */
export interface ZipReport { added: number; failed: string[]; firstError?: string }

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Gets one image body (Blob or Response). Tries the session download, then a signed URL; retries; never throws. */
async function getImage(deps: ZipDeps, kind: ImageKind, path: string, signed: () => Promise<Map<string, string>>): Promise<{ body?: Blob | Response; error?: string }> {
  let error = "";
  for (let i = 0; i < 3; i++) {
    if (deps.download) {
      try { return { body: await deps.download(kind, path) }; } catch (e) { error = msg(e); }
    }
    try {
      const url = (await signed()).get(path);
      if (!url) { error = error || "no signed URL"; }
      else {
        const res = await deps.fetchImage(url);
        if (res.ok) return { body: res };
        error = `HTTP ${res.status}`;
      }
    } catch (e) { error = msg(e); }
    if (i < 2) await sleep(300 * (i + 1));
  }
  return { error };
}

/** Quick check that images can really be fetched, so we never hand the admin an empty ZIP. Returns an error text or null. */
export async function probeExport(samples: AdminSample[], deps: ZipDeps): Promise<string | null> {
  const s = samples[0];
  if (!s) return null;
  const signed = async () => deps.signUrls("cropped", [s.croppedPath]);
  const r = await getImage(deps, "cropped", s.croppedPath, signed);
  return r.body ? null : r.error || "unknown error";
}

/** Yields metadata.csv first, then images. One broken image no longer aborts the archive:
 *  it is retried, then listed in dataset/_missing.txt together with the reason. */
export async function* datasetFiles(samples: AdminSample[], deps: ZipDeps, opts: { includeOriginals: boolean; report?: ZipReport }, batchSize = 50) {
  const report = opts.report ?? { added: 0, failed: [] };
  yield { name: "dataset/metadata.csv", lastModified: new Date(), input: buildCsv(samples, { zip: true, includeOriginals: opts.includeOriginals }) };

  for (let i = 0; i < samples.length; i += batchSize) {
    const batch = samples.slice(i, i + batchSize);
    // Signed URLs are only created (lazily, once per batch) if the session download is unavailable or failed.
    const cache: Partial<Record<ImageKind, Promise<Map<string, string>>>> = {};
    const signedFor = (kind: ImageKind) => () => (cache[kind] ??= deps.signUrls(kind, batch.flatMap((s) => (kind === "cropped" ? [s.croppedPath] : s.originalPath ? [s.originalPath] : []))));

    for (const s of batch) {
      const r = await getImage(deps, "cropped", s.croppedPath, signedFor("cropped"));
      if (r.body) { report.added++; yield { name: `dataset/${zipImageName(s)}`, lastModified: new Date(s.createdAt), input: r.body }; }
      else { report.failed.push(`${zipImageName(s)}  <-  ${r.error}`); report.firstError ??= r.error; }

      if (opts.includeOriginals && s.originalPath) {
        const o = await getImage(deps, "original", s.originalPath, signedFor("original"));
        if (o.body) { report.added++; yield { name: `dataset/${zipOriginalName(s)}`, lastModified: new Date(s.createdAt), input: o.body }; }
        else { report.failed.push(`${zipOriginalName(s)}  <-  ${o.error}`); report.firstError ??= o.error; }
      }
    }
  }

  if (report.failed.length > 0) {
    yield { name: "dataset/_missing.txt", lastModified: new Date(), input: `These files could not be downloaded (file <- reason):\n${report.failed.join("\n")}\n` };
  }
}

export function buildZipResponse(samples: AdminSample[], deps: ZipDeps, opts: { includeOriginals: boolean; report?: ZipReport }): Response {
  return downloadZip(datasetFiles(samples, deps, opts));
}

// -------- Browser download helpers ----------------------------------------------------------

/** Without the File System Access API the ZIP must be built in memory, so cap it to protect the tab. */
export const IN_MEMORY_ZIP_LIMIT = 1500;

type SaveFilePicker = (o: { suggestedName: string; types?: unknown[] }) => Promise<{ createWritable(): Promise<WritableStream> }>;

export async function saveZipResponse(response: Response, fileName: string, sampleCount: number): Promise<void> {
  const picker = (window as unknown as { showSaveFilePicker?: SaveFilePicker }).showSaveFilePicker;
  if (picker && response.body) {
    // Streams straight to disk: memory stays small even for very large datasets.
    const handle = await picker({ suggestedName: fileName, types: [{ description: "ZIP", accept: { "application/zip": [".zip"] } }] });
    await response.body.pipeTo(await handle.createWritable());
    return;
  }
  if (sampleCount > IN_MEMORY_ZIP_LIMIT) {
    throw new Error("LARGE_EXPORT_NEEDS_CHROMIUM");
  }
  saveBlob(await response.blob(), fileName);
}

/** Must be called FIRST in the click handler: browsers only allow the save dialog right after a user click,
 *  so it has to open before any network work (loading rows, checking images). */
export interface ZipTarget { writable: WritableStream | null }

export async function openZipTarget(fileName: string): Promise<ZipTarget> {
  const picker = (window as unknown as { showSaveFilePicker?: SaveFilePicker }).showSaveFilePicker;
  if (!picker) return { writable: null }; // browsers without it fall back to an in-memory download
  const handle = await picker({ suggestedName: fileName, types: [{ description: "ZIP", accept: { "application/zip": [".zip"] } }] });
  return { writable: await handle.createWritable() };
}

/** Throws the chosen file away (nothing is written) when the export cannot proceed. */
export async function cancelZipTarget(target: ZipTarget): Promise<void> {
  try { await (target.writable as (WritableStream & { abort?: () => Promise<void> }) | null)?.abort?.(); } catch { /* ignore */ }
}

export async function writeZip(target: ZipTarget, response: Response, fileName: string, sampleCount: number): Promise<void> {
  if (target.writable && response.body) { await response.body.pipeTo(target.writable); return; }
  if (sampleCount > IN_MEMORY_ZIP_LIMIT) throw new Error("LARGE_EXPORT_NEEDS_CHROMIUM");
  saveBlob(await response.blob(), fileName);
}

export function saveBlob(blob: Blob, fileName: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = fileName;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
}