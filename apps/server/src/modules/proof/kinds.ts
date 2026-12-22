/**
 * What the hub can vouch for (ADR 0081). "Proven" was tried with the real tools for Node with npm
 * and for plain shell scripts only. Every other tool has its own caches and links, which lead back to older code
 * or to the project's main folder: three reviews found a false "Proven" that way in Python, Go and
 * CMake. So a check that starts one of these can pass, and that is said, but it proves nothing yet.
 * A tool leaves this list when its faults were planted and caught.
 */
const TOOLS: Record<string, string> = {
  Python: "python pip pipx pytest tox nox uv uvx poetry pipenv hatch pdm conda mypy",
  Go: "gotestsum golangci-lint",
  Rust: "cargo rustc",
  "Swift or Xcode": "swift swiftc swiftlint swiftformat swift-format xcodebuild xcrun xctest fastlane tuist pod",
  "a C or C++ build": "cmake ctest meson ninja gcc g++ clang clang++ cc c++",
  Docker: "docker docker-compose podman",
  Java: "java javac gradle gradlew mvn mvnw sbt kotlinc",
  Ruby: "ruby bundle bundler rake rspec",
  PHP: "php composer phpunit",
  ".NET": "dotnet",
  Dart: "dart flutter",
  Turborepo: "turbo", Nx: "nx lerna", Bazel: "bazel bazelisk",
  pnpm: "pnpm pnpx", Yarn: "yarn yarnpkg", Bun: "bun bunx", Deno: "deno"
};
const KIND = new Map(Object.entries(TOOLS).flatMap(([kind, names]) => names.split(" ").map((name) => [name, kind] as const)));
/** `go` is also a word, so what it does has to follow. */
const GO = /^go[ \t"',[\]]+(?:test|vet|build|run|generate|install|tool)\b/;

const kindOf = (name: string, rest: string) => KIND.get(name) ?? KIND.get(name.replace(/[\d.]+$/, "")) ?? (GO.test(rest) ? "Go" : undefined);

// Every gap has an end: this reads text an agent wrote, on the hub's only thread.
const FOLDERS = String.raw`(?:[\w.$@{}~-]{0,80}\/){0,12}`;
const PREFIX = String.raw`(?:then|do|else|elif|if|while|until|time|exec|env|cross-env|sudo|nohup|npx|xargs|command(?![ \t]+-[vV])|nice|timeout)`;
/** The first word of a command, also behind `if !`, `A=1`, `timeout 5`, `bash -c "` or Make's `@`. It is only looked at, so
 *  the word behind `timeout 5` is seen as well. */
const COMMAND = new RegExp(String.raw`(?:\b${PREFIX}(?:[ \t]+-[\w=./-]{0,80}){0,8}(?:[ \t]+\d[\w.]{0,9})?[ \t]|\s-l?c[ \t]|[;&|({!"'${"`"}]|^)(?=[ \t]{0,80}[@"'-]{0,2}(?:\w{1,80}=[^\s;&|]{0,200}[ \t]{1,8}){0,5}${FOLDERS}([a-zA-Z][\w.+-]{0,40})(?![\w=:]))`, "dgm");
/** `PYTHON = python3`, or `${PYTHON:-python3}`. */
const NAMED = /(?:=[ \t]{0,8}["']?|:-)(?:[\w.$~-]{0,80}\/){0,12}([a-zA-Z][\w.+-]{0,40})["'}]{0,3}[ \t]{0,8}$/dgm;
/** `execFileSync("python3", …)`, `command: "pytest -q"`, or any text that starts with a tool's name. */
const RUNS = String.raw`(?:\b(?:spawn|exec|run|sh|shell|command|cmd|step|task)|Spawn|Exec|Run|Shell|Command|Cmd|Step|Task)\w{0,20}["']?[ \t]{0,8}[:=(]?[ \t\n]{0,40}`;
const LABEL = String.raw`["'${"`"}][^"'${"`"}\n]{0,80}["'${"`"}],[ \t\n]{0,40}`;
const TEXT = String.raw`\[?["'${"`"}]${FOLDERS}([a-zA-Z][\w.+-]{0,40})(?=["'${"`"}\s])`;
const CALLS = [new RegExp(String.raw`(${RUNS})${TEXT}`, "dg"), new RegExp(String.raw`(${RUNS})${LABEL}${TEXT}`, "dg"), new RegExp(String.raw`([$[,(][ \t\n]{0,40})${TEXT}`, "dg")];
/** Names that are also ordinary words. In code they count only where something is run, or in front of a list of arguments. */
const WORDS = new Set("composer swift java dart ruby docker hatch pod bundle bundler rake ninja meson turbo bun yarn cc".split(" "));
const COMMENT = /^[ \t]*(?:\/\/|\/?\*).*$/gm;
/** What a script only says, unless something runs inside it. */
const SAID = /^[ \t]*#(?!!).*$|\b(?:echo|printf)\b[^\n;&|$`]*(?=$|[\n;&|])/gm;
/** The text without its comments and messages, which name things that nobody runs. */
export const doing = (text: string, code: boolean) => text.replace(code ? COMMENT : SAID, "");

/** The kinds of tool this text (`doing`) starts that the hub cannot vouch for. It reads names, so a hidden call is missed. */
export function kindsIn(text: string, code: boolean): string[] {
  const found = new Set<string>();
  const add = (name: string, at: number) => {
    const kind = kindOf(name, text.slice(at, at + 40));
    if (kind) found.add(kind);
  };
  if (code) {
    for (const re of CALLS) for (const { 1: before, 2: name, indices } of text.matchAll(re)) {
      const [at, end] = indices![2];
      if (/\w/.test(before) || !WORDS.has(name) || /^["'`],[ \t\n]{0,40}\[/.test(text.slice(end, end + 48))) add(name, at);
    }
    return [...found];
  }
  for (const re of [COMMAND, NAMED]) {
    for (const { 0: start, 1: name, indices } of text.matchAll(re)) {
      const [at, end] = indices![1];
      // `python)` can also be one of the cases of a `case`.
      if (text[end] !== ")" || start.endsWith("(")) add(name, at);
    }
  }
  return [...found];
}

/** "Python and Docker" */
export const spoken = (kinds: string[]) => [kinds.slice(0, -1).join(", "), kinds.at(-1)].filter(Boolean).join(" and ");
