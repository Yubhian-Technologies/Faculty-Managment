import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  DRIVE_ROOT_FOLDER_ID,
  MODULE_FOLDERS,
  TEMPLATE_SPECS,
} from "../../../scripts/sync-import-templates.mjs";

const REPO_ROOT = path.resolve(__dirname, "../../..");
const SRC_ROOT = path.join(REPO_ROOT, "src");
const README_PATH = path.join(REPO_ROOT, "README.md");

const TEMPLATE_PATTERN =
  /\b(?:downloadTemplate|handleDownloadTemplate|handleTemplateDownload|createTemplateWorkbook|buildPastAttendanceTemplate)\b|\.download\s*=\s*["'`][^"'`]*template[^"'`]*\.(?:csv|xlsx)/i;

function walkSourceFiles(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkSourceFiles(full, out);
      continue;
    }
    if (!/\.(?:ts|tsx)$/.test(entry.name)) continue;
    if (/\.test\.(?:ts|tsx)$/.test(entry.name)) continue;
    out.push(full);
  }
  return out;
}

describe("import templates inventory & Drive sync registry", () => {
  const readme = fs.readFileSync(README_PATH, "utf8");

  it("documents the Google Drive Import Templates root folder and sync commands in README.md", () => {
    expect(readme).toContain(DRIVE_ROOT_FOLDER_ID);
    expect(readme).toContain("npm run templates:sync");
    expect(readme).toContain("npm run templates:check");
    for (const folder of MODULE_FOLDERS) {
      expect(readme, `README.md must list module folder ${folder}`).toContain(folder);
    }
  });

  it("has valid, unique TEMPLATE_SPECS entries with existing source files documented in README.md", () => {
    const seen = new Set<string>();
    const validFolders = new Set<string>(MODULE_FOLDERS);

    for (const spec of TEMPLATE_SPECS) {
      expect(validFolders.has(spec.driveFolder), `Unknown module folder: ${spec.driveFolder}`).toBe(true);
      const key = `${spec.driveFolder}/${spec.fileName}`;
      expect(seen.has(key), `Duplicate TEMPLATE_SPECS entry: ${key}`).toBe(false);
      seen.add(key);

      expect(spec.sourceFiles.length, `${key} must reference at least one source file`).toBeGreaterThan(0);
      for (const rel of spec.sourceFiles) {
        const abs = path.join(REPO_ROOT, rel);
        expect(fs.existsSync(abs), `Missing source file ${rel} referenced by ${key}`).toBe(true);
      }

      expect(readme, `README.md must list template ${spec.fileName}`).toContain(spec.fileName);
    }
  });

  it("ensures every downloadable template generator in src/ is registered in TEMPLATE_SPECS and README.md", () => {
    const registeredSources = new Set(
      TEMPLATE_SPECS.flatMap((spec) => spec.sourceFiles.map((f) => f.replaceAll("\\", "/")))
    );

    const detected = walkSourceFiles(SRC_ROOT)
      .filter((abs) => TEMPLATE_PATTERN.test(fs.readFileSync(abs, "utf8")))
      .map((abs) => path.relative(REPO_ROOT, abs).replaceAll("\\", "/"))
      .sort();

    const unregistered = detected.filter((rel) => !registeredSources.has(rel));
    expect(
      unregistered,
      `New import template generator(s) found! Add them to scripts/sync-import-templates.mjs and README.md, then run npm run templates:sync:\n${unregistered.join("\n")}`
    ).toEqual([]);

    const missingFromReadme = detected.filter((rel) => !readme.includes(rel));
    expect(
      missingFromReadme,
      `Import template generator(s) missing from README.md:\n${missingFromReadme.join("\n")}`
    ).toEqual([]);
  });
});
