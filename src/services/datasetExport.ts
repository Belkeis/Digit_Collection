import { downloadZip } from "client-zip";
import type { AdminSample, ImageKind, SampleFilters } from "./adminService";

// -------- CSV (pure, unit-tested) ------------------------------------------------------------

const BASE_COLUMNS = ["sample_id", "digit_label", "challenge_type", "collection_method", "writer_id", "selected_character", "dominant_hand", "writing_hand", "created_at", "image_width", "image_height"] as const;

export interface ZipNames { image: string; original: string }

/** RFC 4180 quoting, plus a leading apostrophe on values a spreadsheet would treat as a formula. */
export function csvCell(value: unknown): string {
  let s = value === null || value === undefined ? "" : String(value);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export const extOf = (path: string) => path.split(".").pop()!.toLowerCase();
export const zipImageName = (s: AdminSample) => `${s.digit}/${s.id}.${extOf(s.croppedPath)}`;
export const zipOriginalName = (s: AdminSample) => (s.originalPath ? `originals/${s.digit}/${s.id}.${extOf(s.originalPath)}` : "");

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
    const base = [s.id, s.digit, s.challenge, s.method, s.writerId, s.character, s.dominantHand, s.writingHand, s.createdAt, s.width, s.height];
    const tail = opts.zip
      ? [zipImageName(s), ...(opts.includeOriginals ? [zipOriginalName(s)] : [])]
      : [s.croppedPath, s.originalPath];
    lines.push([...base, ...tail].map(csvCell).join(","));
  }
  return lines.join("\n") + "\n";
}

// -------- Fetching rows --------------------------------------------------------------------

export type PageFetcher = (filters: SampleFilters) => Promise<{ items: AdminSample[]; total: number }>;

/** Approved samples only, regardless of the status filter chosen in the gallery. */
export async function fetchApprovedSamples(filters: SampleFilters, fetchPage: PageFetcher, pageSize = 100): Promise<AdminSample[]> {
  const all: AdminSample[] = [];
  for (let page = 1; ; page++) {
    const { items, total } = await fetchPage({ ...filters, status: "approved", sort: "oldest", page, pageSize });
    all.push(...items);
    if (items.length === 0 || all.length >= total) break;
  }
  return all;
}

// -------- ZIP (streamed) -------------------------------------------------------------------

export interface ZipDeps {
  signUrls: (type: ImageKind, paths: string[]) => Promise<Map<string, string>>;
  fetchImage: (url: string) => Promise<Response>;
}

/** Yields metadata.csv first, then images in small signed-URL batches so memory use stays flat. */
export async function* datasetFiles(samples: AdminSample[], deps: ZipDeps, opts: { includeOriginals: boolean }, batchSize = 50) {
  yield { name: "dataset/metadata.csv", lastModified: new Date(), input: buildCsv(samples, { zip: true, includeOriginals: opts.includeOriginals }) };

  for (let i = 0; i < samples.length; i += batchSize) {
    const batch = samples.slice(i, i + batchSize);
    const cropped = await deps.signUrls("cropped", batch.map((s) => s.croppedPath));
    const originals = opts.includeOriginals
      ? await deps.signUrls("original", batch.flatMap((s) => (s.originalPath ? [s.originalPath] : [])))
      : new Map<string, string>();

    for (const s of batch) {
      const get = async (url: string | undefined, name: string) => {
        if (!url) throw new Error(`missing signed url for ${name}`);
        const res = await deps.fetchImage(url);
        if (!res.ok) throw new Error(`download failed (${res.status}) for ${name}`); // fail loudly, never ship a silently partial dataset
        return res;
      };
      yield { name: `dataset/${zipImageName(s)}`, lastModified: new Date(s.createdAt), input: await get(cropped.get(s.croppedPath), s.id) };
      if (opts.includeOriginals && s.originalPath) {
        yield { name: `dataset/${zipOriginalName(s)}`, lastModified: new Date(s.createdAt), input: await get(originals.get(s.originalPath), s.id) };
      }
    }
  }
}

export function buildZipResponse(samples: AdminSample[], deps: ZipDeps, opts: { includeOriginals: boolean }): Response {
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
