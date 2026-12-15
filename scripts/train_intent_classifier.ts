/**
 * Trains the mofi multinomial logistic regression (softmax) intent classifier
 * with L2 regularization using Adam optimization, evaluates 5-fold stratified
 * cross-validation accuracy, and emits pruned weights to `src/lib/intent/model.ts`.
 *
 * Run with: `bun scripts/train_intent_classifier.ts`
 */

import { writeFileSync } from "node:fs";
import {
    extractFeatures,
    INTENTS,
    type Intent,
    type IntentContext,
} from "../src/lib/intent/features";
import { evaluateQuery } from "../src/lib/calculator";
import { parseDirectUrl } from "../src/lib/queries";
import { fuzzyMatch } from "../src/lib/search";
import { SYSTEM_ACTIONS } from "../src/lib/system";

interface Sample {
    query: string;
    intent: Intent;
    ctx?: IntentContext;
}

// Simulated realistic installed macOS apps so training mirrors runtime context signals
const SAMPLE_APPS = [
    "Spotify",
    "Safari",
    "Visual Studio Code",
    "Slack",
    "Discord",
    "Ghostty",
    "Terminal",
    "iTerm",
    "Finder",
    "Notes",
    "Calendar",
    "Messages",
    "Mail",
    "Music",
    "Photos",
    "Preview",
    "System Settings",
    "Activity Monitor",
    "Xcode",
    "Figma",
    "Notion",
    "Obsidian",
    "1Password",
    "Docker",
    "Arc",
    "Chrome",
    "Firefox",
    "Warp",
    "Zed",
    "Zoom",
    "Linear",
    "Raycast",
    "Raycast",
    "Calculator",
    "Keychain Access",
];

function simulateContext(query: string, override?: IntentContext): IntentContext {
    const trimmed = query.trim();
    const strippedApp = trimmed.replace(/^(?:open|launch|start|switch to)\s+/i, "");

    let bestApp = 0;
    for (const app of SAMPLE_APPS) {
        const m1 = fuzzyMatch(trimmed, app);
        if (m1 && m1.score > bestApp) bestApp = m1.score;
        if (strippedApp !== trimmed) {
            const m2 = fuzzyMatch(strippedApp, app);
            if (m2 && m2.score > bestApp) bestApp = m2.score;
        }
    }

    let bestSys = 0;
    const strippedSys = trimmed.startsWith(":") ? trimmed.slice(1).trim() : trimmed;
    for (const act of SYSTEM_ACTIONS) {
        const mt = fuzzyMatch(strippedSys, act.title);
        if (mt && mt.score > bestSys) bestSys = mt.score;
        for (const kw of act.keywords) {
            const mk = fuzzyMatch(strippedSys, kw);
            if (mk && mk.score - 40 > bestSys) bestSys = mk.score - 40;
        }
    }

    const strippedUrl = trimmed.replace(/^(?:open|go to|visit|browse)\s+/i, "");

    return {
        calcValid: evaluateQuery(trimmed) !== null,
        directUrl:
            parseDirectUrl(trimmed) !== null ||
            (strippedUrl !== trimmed && parseDirectUrl(strippedUrl) !== null),
        appMatchScore: bestApp,
        sysMatchScore: bestSys,
        ...override,
    };
}

const DATASET: Sample[] = [
    // --- APP ---
    ...([
        "spotify",
        "safari",
        "slack",
        "discord",
        "ghostty",
        "terminal",
        "finder",
        "notes",
        "calendar",
        "messages",
        "mail",
        "music",
        "photos",
        "preview",
        "xcode",
        "figma",
        "notion",
        "obsidian",
        "1password",
        "arc",
        "chrome",
        "firefox",
        "warp",
        "zed",
        "zoom",
        "linear",
        "vsc",
        "vs code",
        "visual studio code",
        "activity monitor",
        "system settings",
        "keychain access",
        "iterm",
        "open spotify",
        "open slack",
        "open safari",
        "open terminal",
        "open notes",
        "open figma",
        "open vs code",
        "open visual studio code",
        "open system settings",
        "launch spotify",
        "launch discord",
        "launch xcode",
        "launch obsidian",
        "launch ghostty",
        "start docker",
        "start slack",
        "start zed",
        "switch to safari",
        "switch to terminal",
        "switch to notion",
        "sp",
        "act",
        "set",
        "cal",
        "msg",
        "obs",
        "fig",
        "gho",
        "term",
        "chr",
        "ff",
        "1p",
        "calc app",
        "calculator",
    ] as const).map((q) => ({ query: q, intent: "app" as const })),

    // --- CALC ---
    ...([
        "2 + 2",
        "10 * 5",
        "(2 + 3) * 4",
        "144 / 12",
        "2^10",
        "2^3^2",
        "0.1 + 0.2",
        "-5 + 12",
        "sqrt(144)",
        "sqrt(81)",
        "cbrt(27)",
        "abs(-42)",
        "sin(0)",
        "cos(0)",
        "log(1000)",
        "log2(256)",
        "ln(10)",
        "max(3, 9, 4)",
        "min(12, 4, 8)",
        "2(3 + 4)",
        "2pi",
        "=pi",
        "=e",
        "=42",
        "= 2 + 2",
        "15% of 240",
        "20% of 85",
        "100 + 15%",
        "200 - 25%",
        "80 + 8.5%",
        "0xff",
        "0b1010 + 5",
        "0o755",
        "255 to hex",
        "42 to bin",
        "511 to oct",
        "0xff to dec",
        "72 f to c",
        "212 f to c",
        "0 c to f",
        "100 c in f",
        "300 k to c",
        "5 mi to km",
        "10 km in miles",
        "180 cm to ft",
        "6 ft in cm",
        "12 in to mm",
        "180 lb to kg",
        "75 kg in lbs",
        "500 g to oz",
        "1.5 gb to mb",
        "2048 mb to gb",
        "4096 kb in mb",
        "2 h to s",
        "90 min in h",
        "3 days to hours",
        "what is 2 + 2",
        "what is 15% of 240?",
        "what's 12 times 8",
        "what's 100 divided by 4?",
        "how much is 250 - 18%",
        "how much is 18 * 24",
        "calculate 45 * 19",
        "calculate 2^16",
        "compute sqrt(256)",
        "convert 72 f to c",
        "convert 10 km to miles",
        "convert 180 lb to kg",
        "convert 255 to hex",
        "convert 2.5 gb to mb",
        "how many km in 5 miles?",
        "how many mb in 4 gb",
        "how many seconds in 2 h",
        "square root of 144",
        "50 plus 25",
        "120 minus 35",
        "9 times 14",
        "360 divided by 15",
    ] as const).map((q) => ({ query: q, intent: "calc" as const })),

    // --- SYSTEM ---
    ...([
        ":",
        ":lock",
        ":sleep",
        ":dark",
        ":config",
        ":reload",
        ":quit",
        "lock screen",
        "lock my screen",
        "lock mac",
        "lock computer",
        "lock display",
        "screen lock",
        "sleep",
        "sleep mac",
        "put mac to sleep",
        "put computer to sleep",
        "go to sleep",
        "suspend mac",
        "dark mode",
        "toggle dark mode",
        "switch to dark mode",
        "turn on dark mode",
        "turn off dark mode",
        "enable dark mode",
        "disable dark mode",
        "light mode",
        "toggle light mode",
        "switch to light mode",
        "toggle appearance",
        "change theme",
        "open config",
        "open mofi config",
        "edit config",
        "edit mofi config",
        "edit mofi.toml",
        "mofi config",
        "configure mofi",
        "open settings file",
        "reload",
        "reload config",
        "reload apps",
        "reload mofi",
        "refresh mofi",
        "refresh apps",
        "refresh config",
        "quit mofi",
        "exit mofi",
        "close mofi",
        "shut down mofi",
        "kill mofi",
    ] as const).map((q) => ({ query: q, intent: "system" as const })),

    // --- FILE ---
    ...([
        "~",
        "~/",
        "~/Downloads",
        "~/Downloads/",
        "~/Desktop",
        "~/Documents",
        "~/.config/mofi",
        "/Applications",
        "/etc/hosts",
        "/tmp",
        "/Users/ronak/Projects",
        "f resume",
        "f budget",
        "f notes.md",
        "f mofi.toml",
        "find resume",
        "find resume.pdf",
        "find file budget",
        "find files invoice",
        "find notes.md",
        "find my tax return",
        "find screenshot",
        "find presentation",
        "find report.pdf",
        "locate resume",
        "locate file readme.md",
        "locate package.json",
        "locate invoice",
        "locate my notes",
        "locate project proposal",
        "locate meeting notes",
        "find my slides",
        "find cover letter",
        "find receipt",
        "search files notes",
        "search file contract",
        "browse downloads",
        "browse desktop",
        "browse documents",
        "open downloads",
        "open downloads folder",
        "open desktop",
        "open desktop folder",
        "open documents",
        "open documents folder",
        "open home folder",
        "show downloads",
        "show desktop",
        "show documents",
        "show my files",
        "resume.pdf",
        "budget.xlsx",
        "notes.txt",
        "config.json",
        "screenshot.png",
        "mofi.toml",
        "readme.md",
        "archive.zip",
        "open ~/.zshrc",
        "open ~/Downloads",
    ] as const).map((q) => ({ query: q, intent: "file" as const })),

    // --- SEARCH ---
    ...([
        "g rust borrow checker",
        "g svelte 5 runes",
        "gh tauri v2",
        "gh sveltekit",
        "yt lofi beats",
        "yt rust tutorial",
        "w quantum mechanics",
        "ddg privacy browser",
        "tr bonjour le monde",
        "tr guten morgen",
        "google rust async",
        "google svelte 5 snippets",
        "google best coffee near me",
        "google weather tomorrow",
        "search rust traits",
        "search for tauri global shortcut",
        "search web macos shortcuts",
        "search online flight deals",
        "look up flexbox center",
        "look up git rebase interactive",
        "github tauri",
        "github svelte 5",
        "search github mofi",
        "youtube synthwave",
        "youtube macbook review",
        "watch youtube coding music",
        "wikipedia alan turing",
        "wiki general relativity",
        "duckduckgo linux kernel",
        "translate bonjour",
        "translate hello world to spanish",
        "translate merci beaucoup to english",
        "how to center a div",
        "how to rebase in git",
        "how do i install homebrew",
        "how does tcp work",
        "what is a monad",
        "what is the capital of japan",
        "what is rust ownership",
        "why is the sky blue",
        "who invented linux",
        "when was python created",
        "where is mount fuji",
        "explain neural networks",
        "define idempotent",
        "weather in new york",
        "best restaurants in boston",
        "latest tech news",
        "typescript utility types",
        "css grid cheat sheet",
        "rust lifetime elision rules",
        "macos keyboard shortcuts",
        "svelte 5 effect vs derived",
        "how to cook pasta",
        "nba standings",
    ] as const).map((q) => ({ query: q, intent: "search" as const })),

    // --- SHELL ---
    ...([
        "> ls -la",
        "> brew update",
        "> killall Finder",
        "$ echo hello",
        "$ git status",
        "brew update",
        "brew upgrade",
        "brew install ripgrep",
        "brew list",
        "killall Finder",
        "killall Dock",
        "killall ControlCenter",
        "pkill -9 node",
        "git status",
        "git pull",
        "git log --oneline",
        "ls -la",
        "ls -lh ~/Downloads",
        "mkdir ~/tmp/test",
        "rm -rf /tmp/demo",
        "curl -I https://example.com",
        "ping -c 4 1.1.1.1",
        "docker ps",
        "docker compose up -d",
        "npm run dev",
        "bun run build",
        "bun test",
        "cargo test",
        "cargo build --release",
        "python3 -m http.server",
        "lsof -i :3000",
        "ps aux | grep mofi",
        "echo hello | pbcopy",
        "pbpaste | wc -l",
        "defaults write com.apple.finder AppleShowAllFiles -bool true",
        "dscacheutil -flushcache",
        "ssh prod-server",
        "chmod +x script.sh",
        "run ls -la",
        "run brew update",
        "run killall Finder",
        "run git status",
        "exec pkill Dock",
        "execute brew upgrade",
        "shell echo hi",
        "tmux ls",
        "htop",
        "uptime",
        "whoami",
        "df -h",
    ] as const).map((q) => ({ query: q, intent: "shell" as const })),

    // --- URL ---
    ...([
        "https://svelte.dev",
        "https://github.com/ronakpjain/mofi",
        "https://docs.rs/tauri",
        "http://example.com",
        "http://localhost:3000",
        "localhost:3000",
        "localhost:5173",
        "localhost:8080/api",
        "github.com",
        "github.com/ronakpjain/mofi",
        "docs.rs",
        "docs.rs/tauri",
        "svelte.dev",
        "tauri.app",
        "reddit.com/r/rust",
        "news.ycombinator.com",
        "youtube.com",
        "gmail.com",
        "linear.app",
        "notion.so",
        "vercel.com",
        "npmjs.com",
        "crates.io",
        "bun.sh",
        "chatgpt.com",
        "claude.ai",
        "x.com",
        "open github.com",
        "open youtube.com",
        "open localhost:3000",
        "open https://tauri.app",
        "go to reddit.com",
        "go to docs.rs/tauri",
        "go to localhost:5173",
        "visit svelte.dev",
        "visit crates.io",
        "browse news.ycombinator.com",
    ] as const).map((q) => ({ query: q, intent: "url" as const })),
];

interface FeaturizedSample {
    feats: Record<string, number>;
    label: number;
    query: string;
}

function softmax(logits: number[]): number[] {
    const max = Math.max(...logits);
    const exps = logits.map((v) => Math.exp(v - max));
    const sum = exps.reduce((a, b) => a + b, 0);
    return exps.map((v) => v / sum);
}

interface TrainedWeights {
    vocab: string[];
    biases: number[];
    /** Flat matrix: classIndex * vocab.length + featIndex */
    weights: number[][];
}

function trainSoftmax(samples: FeaturizedSample[]): TrainedWeights {
    const numClasses = INTENTS.length;
    const docFreq = new Map<string, number>();
    for (const s of samples) {
        for (const k of Object.keys(s.feats)) {
            docFreq.set(k, (docFreq.get(k) ?? 0) + 1);
        }
    }
    // Keep all structural/context/word features; require docFreq >= 2 for char 3-grams
    const vocab = Array.from(docFreq.entries())
        .filter(([k, freq]) => !k.startsWith("c3:") || freq >= 2)
        .map(([k]) => k)
        .sort();
    const vocabIndex = new Map<string, number>();
    vocab.forEach((f, i) => vocabIndex.set(f, i));

    const indexed = samples.map((s) => ({
        label: s.label,
        entries: Object.entries(s.feats)
            .filter(([k]) => vocabIndex.has(k))
            .map(([k, v]) => [vocabIndex.get(k)!, v] as [number, number]),
    }));

    const V = vocab.length;
    const W: number[][] = Array.from({ length: numClasses }, () =>
        new Array(V).fill(0),
    );
    const b: number[] = new Array(numClasses).fill(0);

    // Adam optimizer state
    const mW: number[][] = Array.from({ length: numClasses }, () =>
        new Array(V).fill(0),
    );
    const vW: number[][] = Array.from({ length: numClasses }, () =>
        new Array(V).fill(0),
    );
    const mb: number[] = new Array(numClasses).fill(0);
    const vb: number[] = new Array(numClasses).fill(0);

    const lr = 0.08;
    const l2 = 0.0025;
    const beta1 = 0.9;
    const beta2 = 0.999;
    const eps = 1e-8;
    const epochs = 180;
    const n = indexed.length;

    for (let step = 1; step <= epochs; step++) {
        const gW: number[][] = Array.from({ length: numClasses }, () =>
            new Array(V).fill(0),
        );
        const gb: number[] = new Array(numClasses).fill(0);

        for (const item of indexed) {
            const logits = new Array<number>(numClasses);
            for (let c = 0; c < numClasses; c++) {
                let sum = b[c];
                const wc = W[c];
                for (const [fi, val] of item.entries) {
                    sum += wc[fi] * val;
                }
                logits[c] = sum;
            }

            const probs = softmax(logits);
            for (let c = 0; c < numClasses; c++) {
                const err = probs[c] - (c === item.label ? 1 : 0);
                gb[c] += err / n;
                const gwc = gW[c];
                for (const [fi, val] of item.entries) {
                    gwc[fi] += (err * val) / n;
                }
            }
        }

        const bc1 = 1 - Math.pow(beta1, step);
        const bc2 = 1 - Math.pow(beta2, step);

        for (let c = 0; c < numClasses; c++) {
            mb[c] = beta1 * mb[c] + (1 - beta1) * gb[c];
            vb[c] = beta2 * vb[c] + (1 - beta2) * gb[c] * gb[c];
            b[c] -= lr * (mb[c] / bc1) / (Math.sqrt(vb[c] / bc2) + eps);

            const wc = W[c];
            const gwc = gW[c];
            const mwc = mW[c];
            const vwc = vW[c];

            for (let fi = 0; fi < V; fi++) {
                const grad = gwc[fi] + l2 * wc[fi];
                mwc[fi] = beta1 * mwc[fi] + (1 - beta1) * grad;
                vwc[fi] = beta2 * vwc[fi] + (1 - beta2) * grad * grad;
                wc[fi] -=
                    (lr * (mwc[fi] / bc1)) / (Math.sqrt(vwc[fi] / bc2) + eps);
            }
        }
    }

    return { vocab, biases: b, weights: W };
}

function predict(model: TrainedWeights, feats: Record<string, number>): number {
    const vocabIndex = new Map<string, number>();
    model.vocab.forEach((f, i) => vocabIndex.set(f, i));

    const logits = model.biases.slice();
    for (const [k, v] of Object.entries(feats)) {
        const fi = vocabIndex.get(k);
        if (fi === undefined) continue;
        for (let c = 0; c < INTENTS.length; c++) {
            logits[c] += model.weights[c][fi] * v;
        }
    }

    let best = 0;
    for (let c = 1; c < logits.length; c++) {
        if (logits[c] > logits[best]) best = c;
    }
    return best;
}

// Build featurized dataset
const featurized: FeaturizedSample[] = DATASET.map((s) => ({
    query: s.query,
    label: INTENTS.indexOf(s.intent),
    feats: extractFeatures(s.query, simulateContext(s.query, s.ctx)),
}));

// Stratified 5-fold cross-validation
const folds: FeaturizedSample[][] = Array.from({ length: 5 }, () => []);
const byClass: FeaturizedSample[][] = Array.from(
    { length: INTENTS.length },
    () => [],
);
for (const sample of featurized) {
    byClass[sample.label].push(sample);
}
for (const bucket of byClass) {
    bucket.forEach((sample, idx) => {
        folds[idx % 5].push(sample);
    });
}

let cvCorrect = 0;
const cvErrors: Array<{ query: string; expected: Intent; got: Intent }> = [];

for (let f = 0; f < 5; f++) {
    const trainSet = folds.flatMap((fold, idx) => (idx === f ? [] : fold));
    const valSet = folds[f];
    const foldModel = trainSoftmax(trainSet);
    for (const sample of valSet) {
        const pred = predict(foldModel, sample.feats);
        if (pred === sample.label) {
            cvCorrect++;
        } else {
            cvErrors.push({
                query: sample.query,
                expected: INTENTS[sample.label],
                got: INTENTS[pred],
            });
        }
    }
}

const cvAcc = ((cvCorrect / featurized.length) * 100).toFixed(2);
console.log(
    `5-fold CV accuracy: ${cvCorrect}/${featurized.length} (${cvAcc}%)`,
);
if (cvErrors.length > 0) {
    console.log("CV misclassifications:");
    for (const e of cvErrors) {
        console.log(`  "${e.query}" expected=${e.expected} got=${e.got}`);
    }
}

// Train final model on full dataset
const fullModel = trainSoftmax(featurized);
let trainCorrect = 0;
for (const s of featurized) {
    if (predict(fullModel, s.feats) === s.label) trainCorrect++;
}
console.log(
    `Full train accuracy: ${trainCorrect}/${featurized.length} (${((trainCorrect / featurized.length) * 100).toFixed(2)}%)`,
);

// Prune tiny weights and export compact sparse feature table
const PRUNE_THRESHOLD = 0.08;
const sparseWeights: Record<string, number[]> = {};
for (let fi = 0; fi < fullModel.vocab.length; fi++) {
    const col = fullModel.weights.map((wc) => Math.round(wc[fi] * 1000) / 1000);
    const maxAbs = Math.max(...col.map(Math.abs));
    if (maxAbs >= PRUNE_THRESHOLD) {
        sparseWeights[fullModel.vocab[fi]] = col;
    }
}

const biases = fullModel.biases.map((v) => Math.round(v * 1000) / 1000);
const outPath = "/Users/ronak/coding/projects/mofi/src/lib/intent/model.ts";
const output = `/**
 * Auto-generated weights for the mofi natural-language intent classifier.
 *
 * Trained via multinomial logistic regression with L2 regularization
 * (${featurized.length} labeled samples, 5-fold CV accuracy: ${cvAcc}%).
 * Regenerate with: \`bun scripts/train_intent_classifier.ts\`
 */

export interface IntentModel {
    biases: number[];
    weights: Record<string, number[]>;
}

export const INTENT_MODEL: IntentModel = {
    biases: ${JSON.stringify(biases)},
    weights: ${JSON.stringify(sparseWeights)},
};
`;

writeFileSync(outPath, output, "utf-8");
console.log(
    `Wrote ${Object.keys(sparseWeights).length} pruned features (${(output.length / 1024).toFixed(1)} KB) to ${outPath}`,
);
