import { execSync } from "child_process";
import fs from "fs";
import path from "path";
import { performance } from "perf_hooks";
import { updateResults } from "./results.ts";
import { numberFromEnv, selectedLanes, type Lane } from "./lanes.ts";

// This fixture changes the number of component files, each holding a fixed
// number of distinct styling definitions, not the number of rendered instances
// in the main benchmark. The files live in one generated folder per lane that
// is removed in finally, and again at startup in case a run was interrupted.
// The folder is not gitignored: Tailwind skips ignored files when it scans.
const laneList = selectedLanes();
const defaultCounts = [1, 300, 1000];
const DEFINITIONS_PER_FILE = 10;
const BUILD_TIMEOUT_MS = numberFromEnv("BENCHMARK_BUILD_TIMEOUT_MS", 10 * 60 * 1000);
const ROUNDS = roundsFromArgs();
const EMPTY_FIXTURE = "export default function ScaleFixture() {\n  return null;\n}\n";

// Every definition gets its own padding, so N definitions emit N distinct
// rules; with one shared value an atomic compiler folds them into two and the
// sweep only sees the parse. --same keeps that shared value for a local look.
const same = process.argv.includes("--same");
const pad = (i) => (same ? "1px" : `${i + 1}px`);
const twPad = (i) => (same ? "p-px" : `p-[${i + 1}px]`);

function countsFromArgs() {
  const option = process.argv.find((arg) => arg.startsWith("--counts="));
  const raw = option ? option.slice("--counts=".length) : process.env.BENCHMARK_SCALE_COUNTS;
  const values = raw ? raw.split(",") : defaultCounts;
  const counts = values.map(Number).filter((count) => Number.isInteger(count) && count > 0);
  if (!counts.length) throw new Error("--counts must contain positive integers");
  return counts;
}

function roundsFromArgs() {
  const option = process.argv.find((arg) => arg.startsWith("--rounds="));
  if (!option) return numberFromEnv("BENCHMARK_SCALE_ROUNDS", 5);
  const rounds = Number(option.slice("--rounds=".length));
  if (!Number.isInteger(rounds) || rounds <= 0) {
    throw new Error("--rounds must be a positive integer");
  }
  return rounds;
}

// Next records how long each phase of a build took in `.next/trace`, in
// microseconds. The build log carries the same numbers but rounds them to a
// tenth of a second above two seconds. Null when a build has no such phase (a
// lane without TypeScript).
function phaseSeconds(lane: Lane, phase: string): number | null {
  const file = path.join(lane.dir, ".next", "trace");
  if (!fs.existsSync(file)) return null;
  const spans = fs
    .readFileSync(file, "utf8")
    .split("\n")
    .filter(Boolean)
    .flatMap((line) => JSON.parse(line));
  const span = spans.find((entry) => entry.name === phase);
  return span ? span.duration / 1e6 : null;
}

const definitionIndexes = (file) =>
  Array.from({ length: DEFINITIONS_PER_FILE }, (_, i) => file * DEFINITIONS_PER_FILE + i);

// Every kind renders each definition through its own JSX component, styled
// ones included: part of the type check is the JSX itself, and a fixture
// without it would be credited for not having it.
function scaleSource(kind, file) {
  const definitions = [];

  for (const i of definitionIndexes(file)) {
    if (kind === "css-modules") {
      definitions.push(
        `const Scale${i} = () => <div className={styles.item${i}}>Scale fixture</div>;`,
      );
    } else if (kind === "plumeria") {
      definitions.push(
        `const style${i} = css.create({ item: { display: "inline-block", padding: "${pad(i)}" } });\nconst Scale${i} = () => <div sx={style${i}.item}>Scale fixture</div>;`,
      );
    } else if (kind === "plumeria-styled") {
      definitions.push(
        `const Styled${i} = styled.div({ display: "inline-block", padding: "${pad(i)}" });\nconst Scale${i} = () => <Styled${i}>Scale fixture</Styled${i}>;`,
      );
    } else if (kind === "stylex") {
      definitions.push(
        `const style${i} = stylex.create({ item: { display: "inline-block", padding: "${pad(i)}" } });\nconst Scale${i} = () => <div {...stylex.props(style${i}.item)}>Scale fixture</div>;`,
      );
    } else if (kind === "devup") {
      definitions.push(
        `const Scale${i} = () => <Box display="inline-block" padding="${pad(i)}">Scale fixture</Box>;`,
      );
    } else if (kind === "vanilla-extract") {
      definitions.push(
        `const Scale${i} = () => <div className={styles.item${i}}>Scale fixture</div>;`,
      );
    } else if (kind === "panda") {
      definitions.push(
        `const style${i} = css({ display: "inline-block", padding: "${pad(i)}" });\nconst Scale${i} = () => <div className={style${i}}>Scale fixture</div>;`,
      );
    } else if (kind === "styled-components") {
      definitions.push(
        `const Styled${i} = styled.div\`display: inline-block; padding: ${pad(i)};\`;\nconst Scale${i} = () => <Styled${i}>Scale fixture</Styled${i}>;`,
      );
    } else if (kind === "yak") {
      definitions.push(
        `const Styled${i} = styled.div\`display: inline-block; padding: ${pad(i)};\`;\nconst Scale${i} = () => <Styled${i}>Scale fixture</Styled${i}>;`,
      );
    } else if (kind === "yak-css") {
      definitions.push(
        `const Scale${i} = () => <div css={css\`display: inline-block; padding: ${pad(i)};\`}>Scale fixture</div>;`,
      );
    } else if (kind === "linaria") {
      definitions.push(
        `const style${i} = css\`display: inline-block; padding: ${pad(i)};\`;\nconst Scale${i} = () => <div className={style${i}}>Scale fixture</div>;`,
      );
    } else if (kind === "zyzz") {
      definitions.push(`const Scale${i} = () => <div {...styles.item${i}()}>Scale fixture</div>;`);
    } else if (kind === "cn") {
      definitions.push(
        `const Scale${i} = () => <div className={cn("inline-block ${twPad(i)}")}>Scale fixture</div>;`,
      );
    } else {
      definitions.push(
        `const Scale${i} = () => <div className="inline-block ${twPad(i)}">Scale fixture</div>;`,
      );
    }
  }

  const imports = {
    "css-modules": `import styles from "./Scale${file}.module.css";`,
    "vanilla-extract": `import * as styles from "./Scale${file}.css";`,
    panda: 'import { css } from "../../../styled-system/css";',
    plumeria: 'import * as css from "@plumeria/core";',
    "plumeria-styled": 'import { styled } from "@plumeria/react";',
    stylex: 'import * as stylex from "@stylexjs/stylex";',
    devup: 'import { Box } from "@devup-ui/react";',
    yak: 'import { styled } from "@yak/react";',
    "yak-css": 'import { css } from "@yak/react";',
    "styled-components": 'import styled from "styled-components";',
    linaria: 'import { css } from "@linaria/core";',
    zyzz: 'import { style } from "zyzz";',
    cn: 'import { cn } from "cn";',
    tailwind: "",
  };

  if (!(kind in imports)) {
    throw new Error(
      `Unknown scaleKind "${kind}". Add a generator branch here, or set a known scaleKind in the lane's package.json.`,
    );
  }

  const names = definitionIndexes(file).map((i) => `Scale${i}`);
  return `${imports[kind]}\n\n${definitions.join("\n\n")}\n\n${renderAll(`ScaleFile${file}`, names)}${kind === "zyzz" ? zyzzNamespace(file) : ""}`;
}

function renderAll(name, components) {
  return `const components = [${components.join(", ")}];\n\nexport default function ${name}() {\n  return (\n    <>\n      {components.map((Component, i) => (\n        <Component key={i} />\n      ))}\n    </>\n  );\n}\n`;
}

function entrySource(count) {
  const names = Array.from({ length: count }, (_, file) => `ScaleFile${file}`);
  const imports = names.map((name, file) => `import ${name} from "./scale/Scale${file}";`);
  return `${imports.join("\n")}\n\n${renderAll("ScaleFixture", names)}`;
}

// Zyzz keeps a file's definitions in one `namespace styles` at the bottom, so
// its sweep writes them there rather than beside each component.
function zyzzNamespace(file) {
  const members = definitionIndexes(file)
    .map(
      (i) => `  export const item${i} = style({ display: "inline-block", padding: "${pad(i)}" });`,
    )
    .join("\n");
  return `\nnamespace styles {\n${members}\n}\n`;
}

function scaleCss(file) {
  return definitionIndexes(file)
    .map((i) => `.item${i} { display: inline-block; padding: ${pad(i)}; }`)
    .join("\n");
}

// vanilla-extract evaluates its styles in a separate `.css.ts` module, so the
// sweep has to write two files for this lane the way it already does for CSS
// Modules -- the definitions cannot live in the component file.
function scaleVanillaExtract(file) {
  const definitions = definitionIndexes(file)
    .map((i) => `export const item${i} = style({ display: "inline-block", padding: "${pad(i)}" });`)
    .join("\n");
  return `import { style } from "@vanilla-extract/css";\n\n${definitions}\n`;
}

const entryPath = (lane: Lane) => path.join(lane.dir, "src/component/ScaleFixture.tsx");
const scaleDir = (lane: Lane) => path.join(lane.dir, "src/component/scale");

function writeFixture(lane: Lane, count: number) {
  const dir = scaleDir(lane);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  for (let file = 0; file < count; file++) {
    fs.writeFileSync(path.join(dir, `Scale${file}.tsx`), scaleSource(lane.scaleKind, file));
    if (lane.scaleKind === "css-modules") {
      fs.writeFileSync(path.join(dir, `Scale${file}.module.css`), scaleCss(file));
    }
    if (lane.scaleKind === "vanilla-extract") {
      fs.writeFileSync(path.join(dir, `Scale${file}.css.ts`), scaleVanillaExtract(file));
    }
  }
  fs.writeFileSync(entryPath(lane), entrySource(count));
}

function removeFixtures() {
  for (const lane of laneList) {
    fs.rmSync(scaleDir(lane), { recursive: true, force: true });
    fs.writeFileSync(entryPath(lane), EMPTY_FIXTURE);
  }
}

type Sample = {
  buildSeconds: number;
  compileSeconds: number | null;
  typecheckSeconds: number | null;
};

function buildOnce(lane: Lane, count: number): Sample {
  writeFixture(lane, count);
  const env = { ...process.env, ...lane.env, BENCHMARK_SCALE_COUNT: String(count) };
  const options = { cwd: lane.dir, env, stdio: "ignore", timeout: BUILD_TIMEOUT_MS } as const;
  execSync("npm run prebuild", options);
  const start = performance.now();
  execSync("npm run build", options);
  return {
    buildSeconds: (performance.now() - start) / 1000,
    compileSeconds: phaseSeconds(lane, "run-turbopack"),
    typecheckSeconds: phaseSeconds(lane, "run-typescript"),
  };
}

const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;

function median(xs: (number | null)[]): number | null {
  if (!xs.length || xs.some((x) => x === null)) return null;
  const s = [...xs].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

// Two-sided 95% Student t, by degrees of freedom. A bootstrap over five rounds
// can only recombine those five values and comes out too narrow.
const T95 = [12.706, 4.303, 3.182, 2.776, 2.571, 2.447, 2.365, 2.306, 2.262, 2.228];

// Each round builds the control and the lane at the same count minutes apart,
// so their difference drops whatever drifted between rounds.
function pairedMs(lane: (number | null)[], control: (number | null)[]) {
  if (lane.length !== control.length || !lane.length) return null;
  if ([...lane, ...control].some((x) => x === null)) return null;
  const deltas = lane.map((value, round) => (value - control[round]) * 1000);
  const deltaMs = mean(deltas);
  if (deltas.length < 2) return { deltaMs, ci95LowMs: null, ci95HighMs: null, significant: null };

  const variance =
    deltas.reduce((sum, delta) => sum + (delta - deltaMs) ** 2, 0) / (deltas.length - 1);
  const margin = (T95[deltas.length - 2] ?? 2.228) * Math.sqrt(variance / deltas.length);
  const ci95LowMs = deltaMs - margin;
  const ci95HighMs = deltaMs + margin;
  return { deltaMs, ci95LowMs, ci95HighMs, significant: ci95LowMs > 0 || ci95HighMs < 0 };
}

function formatDelta(delta: ReturnType<typeof pairedMs>, digits = 0) {
  if (!delta) return "—";
  const value = delta.deltaMs.toFixed(digits);
  if (delta.ci95LowMs === null) return value;
  return `${value} [${delta.ci95LowMs.toFixed(digits)}, ${delta.ci95HighMs.toFixed(digits)}]`;
}

function run() {
  const counts = [...new Set(countsFromArgs())].sort((a, b) => a - b);
  const control = laneList.find((lane) => lane.baseline)!;
  const failures = new Map<string, { count: number; error: string }>();
  const samples = new Map<string, Sample[]>();
  const samplesOf = (lane: Lane, count: number) => samples.get(`${lane.name}/${count}`) ?? [];
  const failed = (lane: Lane, count: number) =>
    count >= (failures.get(lane.name)?.count ?? Infinity);

  const attempt = (lane: Lane, count: number): Sample | null => {
    if (failed(lane, count)) return null;
    try {
      return buildOnce(lane, count);
    } catch (error) {
      const reason = error instanceof Error ? error.message.split("\n")[0] : String(error);
      failures.set(lane.name, { count, error: `at ${count} files: ${reason}` });
      console.log(`${count}\t${lane.name}\tfailed — ${reason}`);
      if (lane.baseline) throw new Error(`The control lane (${lane.name}) failed to build.`);
      return null;
    }
  };

  removeFixtures();
  try {
    // One discarded build per lane at every count: a warm-up at the smallest
    // alone left the larger ones slow in the first measured round.
    console.log("Warm-up");
    for (const count of counts) for (const lane of laneList) attempt(lane, count);

    for (let round = 0; round < ROUNDS; round++) {
      console.log(`\nRound ${round + 1}/${ROUNDS}`);
      const shift = Math.floor((round * laneList.length) / ROUNDS);
      const rotated = [...laneList.slice(shift), ...laneList.slice(0, shift)];
      const order = round % 2 ? rotated.reverse() : rotated;
      for (const count of counts) {
        for (const lane of order) {
          const sample = attempt(lane, count);
          if (!sample) continue;
          samples.set(`${lane.name}/${count}`, [...samplesOf(lane, count), sample]);
          console.log(
            `${count}\t${lane.name}\t${sample.buildSeconds.toFixed(3)}s` +
              `\t(compile ${sample.compileSeconds?.toFixed(3) ?? "?"}s, types ${sample.typecheckSeconds?.toFixed(3) ?? "?"}s)`,
          );
        }
      }
    }
  } finally {
    removeFixtures();
  }

  const phase = (lane: Lane, count: number, key: keyof Sample) =>
    samplesOf(lane, count).map((sample) => sample[key]);

  const rows = counts.flatMap((count) =>
    laneList
      .filter((lane) => !failed(lane, count))
      .map((lane) => {
        const overControl = (key: keyof Sample) =>
          lane.baseline ? null : pairedMs(phase(lane, count, key), phase(control, count, key));
        return {
          count,
          project: lane.name,
          label: lane.label,
          buildSeconds: median(phase(lane, count, "buildSeconds")),
          compileSeconds: median(phase(lane, count, "compileSeconds")),
          typecheckSeconds: median(phase(lane, count, "typecheckSeconds")),
          compileOverControl: overControl("compileSeconds"),
          buildOverControl: overControl("buildSeconds"),
          samples: samplesOf(lane, count),
        };
      }),
  );

  // What one more file adds to the compile, beyond what it adds to the
  // control's, taken per round from the smallest count to the largest.
  const first = counts[0];
  const last = counts[counts.length - 1];
  const perFile = (lane: Lane) => {
    const from = phase(lane, first, "compileSeconds");
    return phase(lane, last, "compileSeconds").map((seconds, round) =>
      seconds === null || from[round] === null ? null : (seconds - from[round]) / (last - first),
    );
  };
  const slopes =
    counts.length < 2
      ? []
      : laneList
          .filter((lane) => !failed(lane, last))
          .map((lane) => {
            const typical = median(perFile(lane));
            return {
              project: lane.name,
              label: lane.label,
              compileMsPerFile: typical === null ? null : typical * 1000,
              overControl: lane.baseline ? null : pairedMs(perFile(lane), perFile(control)),
            };
          });

  console.log(`\n📈 Component files, ${DEFINITIONS_PER_FILE} distinct definitions each`);
  console.table(
    rows.map((row) => ({
      files: row.count,
      lane: row.label,
      "compile (s)": row.compileSeconds?.toFixed(3) ?? "—",
      "compile over control (ms)": formatDelta(row.compileOverControl),
      "types (s)": row.typecheckSeconds?.toFixed(3) ?? "—",
      "build (s)": row.buildSeconds.toFixed(3),
    })),
  );
  console.table(
    Object.fromEntries(
      slopes.map((slope) => [
        slope.label,
        {
          "compile ms / file": slope.compileMsPerFile?.toFixed(3) ?? "—",
          "over control": slope.overControl ? formatDelta(slope.overControl, 3) : "—",
        },
      ]),
    ),
  );
  console.log(
    `Medians of ${ROUNDS} rounds; a cost over the control is the mean of its per-round ` +
      "differences, with a 95% interval.",
  );

  updateResults({
    scale: {
      status: failures.size ? "partial" : "complete",
      unit: "files",
      definitionsPerFile: DEFINITIONS_PER_FILE,
      rounds: ROUNDS,
      counts,
      measurements: rows,
      slopes,
      failures: [...failures].map(([project, { error }]) => ({ project, error })),
    },
  });
  console.log("\n💾 Wrote scoreboard/public/latest.json");

  if (failures.size) {
    console.error(`\n❌ ${failures.size} lane(s) failed the scale sweep:`);
    for (const [project, { error }] of failures) console.error(`   ${project}: ${error}`);
    process.exitCode = 1;
  }
}

run();
