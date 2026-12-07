// Self-check for the stored chart tools (parseStoredChartTools): what a
// stored value becomes, and that Liquidations is on by default while a
// reader's own choice wins. Pure.
//   npx tsx src/features/max-ai/standalone/chartTools.check.ts
import { DEFAULT_CHART_TOOLS, LIQUIDATION_LAYERS, liquidationLayers, parseStoredChartTools, withLiquidationLayer } from "./ChartTools";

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

// The Liquidations menu's four layers. With nothing stored Side bands and
// Liquidation levels are on and the other two are off (founder, 2026-12-07);
// a reader's own press, on or off, wins over that. Whether the page has data
// for Trader clusters is the page's to say, not the store's (ChartStage draws
// it, and the menu lets it be pressed, only with data).
const layers = (raw: unknown) => liquidationLayers(parseStoredChartTools(JSON.stringify(raw)));
const START = { clusters: false, rail: true, levels: true, heat: false };
eq("the menu's order", LIQUIDATION_LAYERS.map((l) => l.key), ["clusters", "rail", "levels", "heat"]);
eq("nothing stored: Side bands and Liquidation levels on, Trader clusters and Heat map off", liquidationLayers(DEFAULT_CHART_TOOLS), START);
eq("the two on by default are the only two", LIQUIDATION_LAYERS.filter((l) => l.on).map((l) => l.key), ["rail", "levels"]);
eq("a layer switched off stays off", layers({ tools: [], liquidationLayersOff: ["rail"] }), { ...START, rail: false });
eq("two off", layers({ tools: [], liquidationLayersOff: ["rail", "levels"] }), { clusters: false, rail: false, levels: false, heat: false });
eq("a layer switched on stays on", layers({ tools: [], liquidationLayersOn: ["heat"] }), { ...START, heat: true });
eq("Trader clusters is switched on like any other", layers({ tools: [], liquidationLayersOn: ["clusters"] }), { ...START, clusters: true });
eq("every one switched on", layers({ tools: [], liquidationLayersOn: ["clusters", "heat"] }), { clusters: true, rail: true, levels: true, heat: true });
eq("on and off together", layers({ tools: [], liquidationLayersOn: ["heat"], liquidationLayersOff: ["levels"] }), { clusters: false, rail: true, levels: false, heat: true });
// A list stored while all four were on by default: what its reader switched
// off stays off, and a layer they never pressed starts as it now does.
eq("an old list with Heat map off: still off, Trader clusters off too", layers({ tools: [], liquidationLayersOff: ["heat"] }), START);
eq("an old list with Side bands off: off, and the rest as they now start", layers({ tools: [], liquidationLayersOff: ["rail"] }), { clusters: false, rail: false, levels: true, heat: false });
eq("only Trader clusters waits on data the page hands over", LIQUIDATION_LAYERS.filter((l) => l.needsData).map((l) => l.key), ["clusters"]);
eq("unknown and repeated layers are dropped, the rest in the menu's order", parseStoredChartTools(JSON.stringify({ tools: [], liquidationLayersOff: ["heat", "nope", "rail", "heat", 3] })).liquidationLayersOff, ["rail", "heat"]);
eq("the same for the layers switched on", parseStoredChartTools(JSON.stringify({ tools: [], liquidationLayersOn: ["heat", "nope", "clusters", "heat", 3] })).liquidationLayersOn, ["clusters", "heat"]);
eq("a list that is not a list is no choice", "liquidationLayersOff" in parseStoredChartTools(JSON.stringify({ tools: [], liquidationLayersOff: "heat" })), false);
eq("nor is one for the layers switched on", "liquidationLayersOn" in parseStoredChartTools(JSON.stringify({ tools: [], liquidationLayersOn: "heat" })), false);
eq("an empty list is kept as no choice", "liquidationLayersOff" in parseStoredChartTools(JSON.stringify({ tools: [], liquidationLayersOff: [] })), false);
eq("an empty list of layers switched on too", "liquidationLayersOn" in parseStoredChartTools(JSON.stringify({ tools: [], liquidationLayersOn: [] })), false);
eq("a layer in both lists is off, and is dropped from the ones switched on", parseStoredChartTools(JSON.stringify({ tools: [], liquidationLayersOn: ["heat", "rail"], liquidationLayersOff: ["heat"] })), { expanded: false, tools: ["liquidations"], view: "candles", liquidationLayersOff: ["heat"], liquidationLayersOn: ["rail"] });
eq("the layers and Liquidations' own choice travel together", parseStoredChartTools(JSON.stringify({ tools: ["volume"], liquidationsChosen: false, liquidationLayersOff: ["levels"], liquidationLayersOn: ["clusters"] })), { expanded: false, tools: ["volume"], view: "candles", liquidationsChosen: false, liquidationLayersOff: ["levels"], liquidationLayersOn: ["clusters"] });

// A press on a layer's row (withLiquidationLayer): recorded as the reader's
// own choice whichever way it goes.
const base = parseStoredChartTools(null);
const heatOn = withLiquidationLayer(base, "heat", true);
eq("Heat map pressed on: recorded as switched on", heatOn.liquidationLayersOn, ["heat"]);
eq("and it is on", liquidationLayers(heatOn), { ...START, heat: true });
const heatOff = withLiquidationLayer(heatOn, "heat", false);
eq("pressed off again: recorded as switched off, no longer as switched on", [heatOff.liquidationLayersOff, "liquidationLayersOn" in heatOff], [["heat"], false]);
eq("and it is off", liquidationLayers(heatOff), START);
const railOff = withLiquidationLayer(base, "rail", false);
eq("Side bands pressed off: recorded", [railOff.liquidationLayersOff, liquidationLayers(railOff).rail], [["rail"], false]);
const railOn = withLiquidationLayer(railOff, "rail", true);
eq("pressed on again: recorded as switched on, so it stays on whatever the default becomes", [railOn.liquidationLayersOn, "liquidationLayersOff" in railOn, liquidationLayers(railOn).rail], [["rail"], false, true]);
eq("a press that changes nothing hands the same state back", [withLiquidationLayer(heatOn, "heat", true) === heatOn, withLiquidationLayer(railOff, "rail", false) === railOff], [true, true]);
eq("a layer on by default, pressed on: now the reader's own choice", withLiquidationLayer(base, "rail", true).liquidationLayersOn, ["rail"]);
eq("the lists stay in the menu's order", withLiquidationLayer(withLiquidationLayer(heatOn, "clusters", true), "levels", false), { expanded: false, tools: ["liquidations", "volume"], view: "candles", liquidationLayersOff: ["levels"], liquidationLayersOn: ["clusters", "heat"] });
eq("an unknown layer changes nothing", withLiquidationLayer(base, "nope" as never, true) === base, true);
eq("the rest of the state is kept", withLiquidationLayer({ expanded: true, tools: ["volume"], view: "line", liquidationsChosen: false }, "heat", true), { expanded: true, tools: ["volume"], view: "line", liquidationsChosen: false, liquidationLayersOn: ["heat"] });

console.log(failed ? `\n${failed} FAILED` : "\nall pass");
process.exitCode = failed ? 1 : 0;
