import { mkdir, stat, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join, relative, resolve } from "node:path";
import { parseArgs } from "node:util";
import { clearConfig, resolveCredentials } from "./auth.js";
import {
  type ConfluencePage,
  fetchDescendantPages,
  fetchPage,
  fetchSpacePages,
} from "./confluence.js";
import { convertHtml } from "./converter.js";

const { values, positionals } = parseArgs({
  options: {
    space: { type: "string", short: "s" },
    recursive: { type: "boolean", short: "r", default: false },
    output: { type: "string", short: "o" },
    overwrite: { type: "boolean", default: false },
    "reset-auth": { type: "boolean", default: false },
    verbose: { type: "boolean", short: "v", default: false },
    version: { type: "boolean", short: "V", default: false },
    help: { type: "boolean", short: "h", default: false },
  },
  allowPositionals: true,
});

if (values.version) {
  const require = createRequire(import.meta.url);
  const { version } = require("../package.json");
  console.log(`conflumark v${version}`);
  process.exit(0);
}

if (values.help) {
  console.log(
    `
Usage: conflumark [options] [pageIds...]

Export Confluence Cloud pages to Markdown.

Arguments:
  pageIds                 Confluence page IDs to export

Options:
  -s, --space <key>       Export all pages in a space
  -r, --recursive         Include child pages recursively
  -o, --output <dir>      Output directory (default: ".")
  --overwrite             Overwrite existing files
  --reset-auth            Clear stored credentials
  -v, --verbose           Show detailed output
  -V, --version           Show version number
  -h, --help              Show this help message

Environment variables:
  CONFLUENCE_URL          Confluence base URL (e.g., https://your-site.atlassian.net)
  CONFLUENCE_EMAIL        Account email
  CONFLUENCE_TOKEN        API token

Examples:
  npx conflumark 12345 67890
  npx conflumark -s MYSPACE -o ./docs
  npx conflumark 12345 -r -o ./docs
  npx conflumark --reset-auth`.trim(),
  );
  process.exit(0);
}

if (values["reset-auth"]) {
  await clearConfig();
  process.exit(0);
}

if (positionals.length === 0 && !values.space) {
  console.error(
    "Error: Specify page IDs or use --space <key>. See --help for usage.",
  );
  process.exit(1);
}

function sanitizeFilename(title: string): string {
  return title
    .replace(/[<>:"/\\|?*]/g, "_")
    .replace(/\s+/g, "_")
    .replace(/_+/g, "_")
    .replace(/^_|_$/g, "")
    .substring(0, 200);
}

const outputDir = resolve(values.output || ".");
const creds = await resolveCredentials();

// Collect pages to export
const pages: ConfluencePage[] = [];

if (values.space) {
  if (values.verbose) {
    console.log(`Fetching pages from space "${values.space}"...`);
  }
  const spacePages = await fetchSpacePages(creds, values.space);
  pages.push(...spacePages);
} else {
  for (const pageId of positionals) {
    if (values.verbose) {
      console.log(`Fetching page ${pageId}...`);
    }
    const page = await fetchPage(creds, pageId);
    pages.push(page);

    if (values.recursive) {
      if (values.verbose) {
        console.log(`Fetching child pages of "${page.title}"...`);
      }
      const children = await fetchDescendantPages(creds, pageId);
      pages.push(...children);
    }
  }
}

if (pages.length === 0) {
  console.log("No pages found.");
  process.exit(0);
}

console.log(`Found ${pages.length} page(s).`);

await mkdir(outputDir, { recursive: true });

let converted = 0;
let skipped = 0;
let failed = 0;

for (const page of pages) {
  const filename = `${sanitizeFilename(page.title)}.md`;
  const filePath = join(outputDir, filename);

  if (!values.overwrite) {
    try {
      await stat(filePath);
      if (values.verbose) {
        console.log(`  Skip: ${filename} (already exists)`);
      }
      skipped++;
      continue;
    } catch {
      // File doesn't exist, proceed
    }
  }

  try {
    const markdown = convertHtml(page.html);
    await writeFile(filePath, `# ${page.title}\n\n${markdown}`, "utf-8");
    converted++;
    if (values.verbose) {
      console.log(
        `  Done: ${page.title} -> ${relative(process.cwd(), filePath)}`,
      );
    }
  } catch (err) {
    failed++;
    console.error(
      `  Fail: ${page.title} - ${err instanceof Error ? err.message : err}`,
    );
  }
}

console.log(
  `\nComplete: ${converted} converted, ${skipped} skipped, ${failed} failed.`,
);
