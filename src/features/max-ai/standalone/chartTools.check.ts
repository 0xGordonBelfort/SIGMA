// Self-check for the stored chart tools (parseStoredChartTools): what a
// stored value becomes, and that Liquidations is on by default while a
// reader's own choice wins. Pure.
//   npx tsx src/features/max-ai/standalone/chartTools.check.ts
import { DEFAULT_CHART_TOOLS, LIQUIDATION_LAYERS, liquidationLayers, parseStoredChartTools } from "./ChartTools";

let failed = 0;
const eq = (name: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : ` — got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`}`);
};
const tools = (raw: unknown) => parseStoredChartTools(typeof raw === "string" ? raw : JSON.stringify(raw)).tools;

eq("nothing stored: the default, with Liquidations on", parseStoredChartTools(null), DEFAULT_CHART_TOOLS);
eq("the default draws Liquidations and Volume", DEFAULT_CHART_TOOLS.tools, ["liquidations", "volume"]);
eq("not JSON: the default", parseStoredChartTools("{nope"), DEFAULT_CHART_TOOLS);
eq("not an object: the default", parseStoredChartTools("[1,2]"), DEFAULT_CHART_TOOLS);

// A list stored before the choice was recorded.
eq("an old list without Liquidations, no choice recorded: on", tools({ expanded: false, tools: ["volume"], view: "candles" }), ["liquidations", "volume"]);
eq("an old list with Liquidations: still on", tools({ expanded: false, tools: ["liquidations", "ema9"], view: "candles" }), ["liquidations", "ema9"]);
eq("an old empty list: Liquidations on, nothing else", tools({ expanded: true, tools: [], view: "line" }), ["liquidations"]);
eq("no list at all: the default tools", tools({ expanded: true }), ["liquidations", "volume"]);

// The reader's own choice wins, whatever the list says.
eq("switched off: stays off", tools({ tools: ["volume"], liquidationsChosen: false }), ["volume"]);
eq("switched off beats a list that still names it", tools({ tools: ["liquidations", "volume"], liquidationsChosen: false }), ["volume"]);
eq("switched on: on", tools({ tools: ["volume"], liquidationsChosen: true }), ["liquidations", "volume"]);
eq("switched off with no list: the default less Liquidations", tools({ liquidationsChosen: false }), ["volume"]);
eq("the choice is kept in the state", parseStoredChartTools(JSON.stringify({ tools: [], liquidationsChosen: false })).liquidationsChosen, false);
eq("no choice is kept as no choice", "liquidationsChosen" in parseStoredChartTools(JSON.stringify({ tools: ["volume"] })), false);
eq("a choice that is not a boolean is no choice", tools({ tools: ["volume"], liquidationsChosen: "no" }), ["liquidations", "volume"]);

// What it always did.
eq("unknown and repeated keys are dropped, the rest in the row's order", tools({ tools: ["volume", "macd", "ema9", "ema9", 7], liquidationsChosen: false }), ["ema9", "volume"]);
eq("the view is kept", parseStoredChartTools(JSON.stringify({ tools: [], view: "line" })).view, "line");
eq("an unknown view is candles", parseStoredChartTools(JSON.stringify({ tools: [], view: "bars" })).view, "candles");
eq("expanded is kept", parseStoredChartTools(JSON.stringify({ expanded: true, tools: [] })).expanded, true);

// The Liquidations menu's four layers: all on with nothing stored. Whether
// the page has data for Trader clusters is the page's to say, not the store's
// (ChartStage draws it, and the menu lets it be pressed, only with data).
const layers = (raw: unknown) => liquidationLayers(parseStoredChartTools(JSON.stringify(raw)));
eq("the menu's order", LIQUIDATION_LAYERS.map((l) => l.key), ["clusters", "rail", "levels", "heat"]);
eq("nothing stored: every layer is on", liquidationLayers(DEFAULT_CHART_TOOLS), { clusters: true, rail: true, levels: true, heat: true });
eq("a layer switched off stays off", layers({ tools: [], liquidationLayersOff: ["heat"] }), { clusters: true, rail: true, levels: true, heat: false });
eq("two off", layers({ tools: [], liquidationLayersOff: ["rail", "levels"] }), { clusters: true, rail: false, levels: false, heat: true });
eq("Trader clusters is switched off like any other", layers({ tools: [], liquidationLayersOff: ["clusters"] }), { clusters: false, rail: true, levels: true, heat: true });
eq("only Trader clusters waits on data the page hands over", LIQUIDATION_LAYERS.filter((l) => l.needsData).map((l) => l.key), ["clusters"]);
eq("unknown and repeated layers are dropped, the rest in the menu's order", parseStoredChartTools(JSON.stringify({ tools: [], liquidationLayersOff: ["heat", "nope", "rail", "heat", 3] })).liquidationLayersOff, ["rail", "heat"]);
eq("a list that is not a list is no choice", "liquidationLayersOff" in parseStoredChartTools(JSON.stringify({ tools: [], liquidationLayersOff: "heat" })), false);
eq("an empty list is kept as no choice", "liquidationLayersOff" in parseStoredChartTools(JSON.stringify({ tools: [], liquidationLayersOff: [] })), false);
eq("the layers and Liquidations' own choice travel together", parseStoredChartTools(JSON.stringify({ tools: ["volume"], liquidationsChosen: false, liquidationLayersOff: ["levels"] })), { expanded: false, tools: ["volume"], view: "candles", liquidationsChosen: false, liquidationLayersOff: ["levels"] });

console.log(failed ? `\n${failed} FAILED` : "\nall pass");
process.exitCode = failed ? 1 : 0;
