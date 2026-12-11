import os from "node:os";
import path from "node:path";

/**
 * Project company (ADR 0045): the repos the hub improves besides itself. Each target says
 * where the repo lives and how its nightly QA sweep runs. Mali Ritam is the pilot; a
 * "company pack" for new projects comes after it (ADR 0045, decision 8).
 */

export interface IosSweepConfig {
  /** `.xcodeproj` path, relative to the repo root. */
  project: string;
  scheme: string;
  /** Commands run in the sweep's tree before `xcodebuild` (e.g. XcodeGen), as [cmd, ...args]. */
  prepare: string[][];
  /** `-only-testing:` identifiers the nightly sweep runs. */
  tests: string[];
  /** Simulator name prefix to pick an available device by (first match, newest runtime). */
  devicePrefix: string;
}

export interface CompanyTarget {
  /** Short id used in folders, the CLI and the database. */
  id: string;
  name: string;
  /** `owner/name` on GitHub. */
  repo: string;
  /** The local clone the sweep makes worktrees from. */
  repoDir: string;
  kind: "ios";
  ios: IosSweepConfig;
}

/** Where the Mali Ritam clone lives: `HUB_MALIRITAM_DIR`, else `~/Desktop/MaliRitam` (as `workspaceMap.ts`). */
export function maliRitamDir(env: NodeJS.ProcessEnv = process.env, home = os.homedir()): string {
  const fromEnv = env.HUB_MALIRITAM_DIR?.trim();
  return fromEnv ? path.resolve(fromEnv) : path.join(home, "Desktop", "MaliRitam");
}

export function companyTargets(env: NodeJS.ProcessEnv = process.env, home = os.homedir()): CompanyTarget[] {
  return [
    {
      id: "maliritam",
      name: "Mali Ritam",
      repo: "kljajic-luka/MaliRitam",
      repoDir: maliRitamDir(env, home),
      kind: "ios",
      ios: {
        project: "ios/LittleRhythm.xcodeproj",
        scheme: "LittleRhythmApp",
        prepare: [["bash", "scripts/gen-xcodeproj.sh"]],
        // The 11-scenario screenshot matrix, the full app tour, and the standard-size accessibility audit.
        tests: [
          "LittleRhythmUITests/LittleRhythmVisualQATests",
          "LittleRhythmUITests/FullAppTourUITests",
          "LittleRhythmUITests/R9AccessibilityUITests/testWelcomeProfileAndHomeDay"
        ],
        devicePrefix: "iPhone"
      }
    }
  ];
}

export function findTarget(id: string, targets = companyTargets()): CompanyTarget | undefined {
  const key = id.trim().toLowerCase();
  return targets.find((t) => t.id === key || t.name.toLowerCase() === key);
}
