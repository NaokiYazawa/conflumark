import { chmod, mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline/promises";

export interface Credentials {
  baseUrl: string;
  email: string;
  apiToken: string;
}

const CONFIG_DIR = join(homedir(), ".config", "conflumark");
const CONFIG_FILE = join(CONFIG_DIR, "config.json");

async function loadConfig(): Promise<Partial<Credentials>> {
  try {
    const data = await readFile(CONFIG_FILE, "utf-8");
    return JSON.parse(data);
  } catch {
    return {};
  }
}

async function saveConfig(credentials: Credentials): Promise<void> {
  await mkdir(CONFIG_DIR, { recursive: true });
  await writeFile(CONFIG_FILE, JSON.stringify(credentials, null, 2), "utf-8");
  await chmod(CONFIG_FILE, 0o600);
}

export async function clearConfig(): Promise<void> {
  try {
    await unlink(CONFIG_FILE);
    console.log("Stored credentials removed.");
  } catch {
    console.log("No stored credentials found.");
  }
}

export async function resolveCredentials(): Promise<Credentials> {
  // Tier 1: Environment variables
  const fromEnv: Partial<Credentials> = {
    baseUrl: process.env.CONFLUENCE_URL,
    email: process.env.CONFLUENCE_EMAIL,
    apiToken: process.env.CONFLUENCE_TOKEN,
  };

  if (fromEnv.baseUrl && fromEnv.email && fromEnv.apiToken) {
    return fromEnv as Credentials;
  }

  // Tier 2: Stored config (merge with partial env vars)
  const stored = await loadConfig();
  const merged: Partial<Credentials> = {
    baseUrl: fromEnv.baseUrl || stored.baseUrl,
    email: fromEnv.email || stored.email,
    apiToken: fromEnv.apiToken || stored.apiToken,
  };

  if (merged.baseUrl && merged.email && merged.apiToken) {
    return merged as Credentials;
  }

  // Tier 3: Interactive prompt (TTY only)
  if (!process.stdin.isTTY) {
    console.error(
      "Error: Confluence credentials not found.\n" +
        "Set environment variables:\n" +
        "  CONFLUENCE_URL=https://your-site.atlassian.net\n" +
        "  CONFLUENCE_EMAIL=you@example.com\n" +
        "  CONFLUENCE_TOKEN=your-api-token\n" +
        "\nOr run interactively to configure.",
    );
    process.exit(1);
  }

  console.log("Confluence credentials not found. Let's set them up.\n");

  const rl = createInterface({ input: process.stdin, output: process.stdout });

  const credentials: Credentials = {
    baseUrl:
      merged.baseUrl ||
      (await rl.question(
        "Confluence URL (e.g., https://your-site.atlassian.net): ",
      )),
    email: merged.email || (await rl.question("Email: ")),
    apiToken: merged.apiToken || (await rl.question("API token: ")),
  };

  const save = await rl.question("\nSave credentials for future use? (Y/n): ");
  rl.close();

  if (save.toLowerCase() !== "n") {
    await saveConfig(credentials);
    console.log(`Credentials saved to ${CONFIG_FILE}`);
  }

  console.log();
  return credentials;
}
