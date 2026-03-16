import type { Credentials } from "./auth.js";

export interface ConfluencePage {
  id: string;
  title: string;
  html: string;
}

function authHeader(creds: Credentials): string {
  const encoded = Buffer.from(`${creds.email}:${creds.apiToken}`).toString(
    "base64",
  );
  return `Basic ${encoded}`;
}

function apiUrl(creds: Credentials, path: string): string {
  const base = creds.baseUrl.replace(/\/$/, "");
  return `${base}/wiki/rest/api${path}`;
}

const TIMEOUT_MS = 30_000;

async function apiFetch(creds: Credentials, path: string): Promise<unknown> {
  const url = apiUrl(creds, path);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);

  let res: Response;
  try {
    res = await fetch(url, {
      headers: {
        Authorization: authHeader(creds),
        Accept: "application/json",
      },
      signal: controller.signal,
    });
  } catch (err) {
    clearTimeout(timer);
    if (err instanceof DOMException && err.name === "AbortError") {
      throw new Error(`Request timed out after ${TIMEOUT_MS / 1000}s: ${url}`);
    }
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(`Connection failed: ${msg}`);
  }

  clearTimeout(timer);

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`API error ${res.status}: ${text}`);
  }

  return res.json();
}

interface ContentResponse {
  id: string;
  title: string;
  body: { storage: { value: string } };
}

interface PaginatedResponse {
  results: ContentResponse[];
  size: number;
}

export async function fetchPage(
  creds: Credentials,
  pageId: string,
): Promise<ConfluencePage> {
  const data = (await apiFetch(
    creds,
    `/content/${pageId}?expand=body.storage`,
  )) as ContentResponse;

  return {
    id: data.id,
    title: data.title,
    html: data.body.storage.value,
  };
}

export async function fetchSpacePages(
  creds: Credentials,
  spaceKey: string,
): Promise<ConfluencePage[]> {
  const pages: ConfluencePage[] = [];
  let start = 0;
  const limit = 25;

  for (;;) {
    const data = (await apiFetch(
      creds,
      `/content?spaceKey=${encodeURIComponent(spaceKey)}&type=page&expand=body.storage&limit=${limit}&start=${start}`,
    )) as PaginatedResponse;

    for (const result of data.results) {
      pages.push({
        id: result.id,
        title: result.title,
        html: result.body.storage.value,
      });
    }

    if (data.size < limit) break;
    start += limit;
  }

  return pages;
}

export async function fetchDescendantPages(
  creds: Credentials,
  pageId: string,
): Promise<ConfluencePage[]> {
  const pages: ConfluencePage[] = [];
  let start = 0;
  const limit = 25;

  for (;;) {
    const data = (await apiFetch(
      creds,
      `/content/${pageId}/descendant/page?expand=body.storage&limit=${limit}&start=${start}`,
    )) as PaginatedResponse;

    for (const result of data.results) {
      pages.push({
        id: result.id,
        title: result.title,
        html: result.body.storage.value,
      });
    }

    if (data.size < limit) break;
    start += limit;
  }

  return pages;
}
