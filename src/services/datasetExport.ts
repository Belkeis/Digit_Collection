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
}

/** Filled in while the archive streams, so the UI can say exactly what was and was not exported. */
export interface ZipReport { added: number; failed: string[] }

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Downloads one image, retrying transient failures. Returns null (and never throws) if it still fails. */
async function downloadWithRetry(deps: ZipDeps, url: string | undefined, attempts = 3): Promise<Response | null> {
  if (!url) return null;
  for (let i = 0; i < attempts; i++) {
    try {
      const res = await deps.fetchImage(url);
      if (res.ok) return res;
    } catch { /* network hiccup: retry */ }
    if (i < attempts - 1) await sleep(300 * (i + 1));
  }
  return null;
}

/** Yields metadata.csv first, then images in small signed-URL batches so memory use stays flat.
 *  One broken image no longer aborts the whole archive: it is retried, then listed in dataset/_missing.txt. */
export async function* datasetFiles(samples: AdminSample[], deps: ZipDeps, opts: { includeOriginals: boolean; report?: ZipReport }, batchSize = 50) {
  const report = opts.report ?? { added: 0, failed: [] };
  yield { name: "dataset/metadata.csv", lastModified: new Date(), input: buildCsv(samples, { zip: true, includeOriginals: opts.includeOriginals }) };

  for (let i = 0; i < samples.length; i += batchSize) {
    const batch = samples.slice(i, i + batchSize);
    let cropped = new Map<string, string>();
    let originals = new Map<string, string>();
    try {
      cropped = await deps.signUrls("cropped", batch.map((s) => s.croppedPath));
      if (opts.includeOriginals) originals = await deps.signUrls("original", batch.flatMap((s) => (s.originalPath ? [s.originalPath] : [])));
    } catch { /* every file of this batch is reported as missing below */ }

    for (const s of batch) {
      const res = await downloadWithRetry(deps, cropped.get(s.croppedPath));
      if (res) { report.added++; yield { name: `dataset/${zipImageName(s)}`, lastModified: new Date(s.createdAt), input: res }; }
      else report.failed.push(zipImageName(s));

      if (opts.includeOriginals && s.originalPath) {
        const orig = await downloadWithRetry(deps, originals.get(s.originalPath));
        if (orig) { report.added++; yield { name: `dataset/${zipOriginalName(s)}`, lastModified: new Date(s.createdAt), input: orig }; }
        else report.failed.push(zipOriginalName(s));
      }
    }
  }

  if (report.failed.length > 0) {
    yield { name: "dataset/_missing.txt", lastModified: new Date(), input: `These files could not be downloaded:\n${report.failed.join("\n")}\n` };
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

export function saveBlob(blob: Blob, fileName: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = fileName;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
}