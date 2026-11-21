// Self-check for the prediction-market reader and the sentiment signal it
// feeds into the market read. Run:
//   npx tsx src/features/max-ai/macro/polymarket.check.ts
// Prints one line per case and exits non-zero on any failure.
// It runs OFFLINE: every request goes to the fake fetch below, and it must
// never reach the network. The FIXTURES and HISTORY blocks are real replies
// recorded on 2026-11-21 (trimmed to the fields the reader uses); anything
// built from them with `edit(...)` or `pm(...)` is synthetic and must never
// reach the UI.
import { createRequire } from "node:module";
import type { PredictionFeed, PredictionMarket } from "../core/analysisTypes";
import { READ_DEFINITION, READ_WEIGHTS, readMarket, readSentiment } from "../core/marketRead";
import type { Bar } from "../types";

// polymarket.ts imports "server-only", which throws when loaded outside
// Next's server build. The guard is about bundling, not about this script,
// so it is answered with an empty module here (as chainlink.check.ts does).
const load = createRequire(__filename);
const guard = load.resolve("server-only");
load.cache[guard] = { id: guard, filename: guard, loaded: true, exports: {} } as unknown as NodeJS.Module;
const {
  MAX_HISTORY_POINTS,
  MAX_MARKETS,
  RULE_CUT,
  RULE_HIKE,
  RULE_INFLATION_HIGH,
  TOPIC_CAP,
  TOPIC_QUERIES,
  candidateFromEvent,
  classifyTopic,
  leanFor,
  num,
  parseList,
  rankCandidates,
  readPredictionMarkets,
  trimHistory,
} = load("./polymarket") as typeof import("./polymarket");

let failed = 0;
function check(name: string, ok: boolean, got: string) {
  if (!ok) failed += 1;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name} — ${got}`);
}

// ── Recorded replies ────────────────────────────────────────────────────
// GET https://gamma-api.polymarket.com/events/keyset?closed=false&tag_slug=…
// &order=volume24hr&ascending=false, 2026-11-21 04:30 UTC. One event per
// key; fields, descriptions and (for the long ones) markets trimmed, values
// untouched.
// Note outcomes / outcomePrices / clobTokenIds: JSON text inside the JSON.
type Ev = Record<string, unknown> & { markets: Record<string, unknown>[] };
const FIXTURES: Record<string, Ev> = {
  fedDecision: {"id":"770450","slug":"fed-decision-in-december-20260729232808632","title":"Fed Decision in December?","endDate":"2026-12-10T04:59:00Z","liquidity":2881925.21963,"volume24hr":4052140.8476430005,"negRisk":true,"active":true,"closed":false,"description":"The FED interest rates are defined in this market by the upper bound of the target federal funds range. The decisions on the target federal funds range are made","tags":[{"id":"159","slug":"fed"},{"id":"100478","slug":"fomc"},{"id":"126","slug":"trump"},{"id":"100328","slug":"economy"},{"id":"100196","slug":"fed-rates"},{"id":"104088","slug":"kevin-warsh"},{"id":"103176","slug":"Global-Rates"},{"id":"101800","slug":"economic-policy"},{"id":"102000","slug":"macro-indicators"},{"id":"101757","slug":"recurring"}],"markets":[{"id":"3215005","question":"Will the Fed decrease interest rates by 50+ bps after the December 2026 meeting?","groupItemTitle":"50+ bps decrease","outcomes":"[\"Yes\", \"No\"]","outcomePrices":"[\"0.0045\", \"0.9955\"]","clobTokenIds":"[\"17640596861394454242836532536014033416733783473450136742726948856144855149507\", \"104236736263775307891497202874191911203963566711959725788584750440530976742193\"]","volume24hr":395511.8573370002,"liquidityNum":191434.17013,"endDate":"2026-12-09T23:59:00Z","oneDayPriceChange":0.003,"active":true,"closed":false,"acceptingOrders":true},{"id":"3215006","question":"Will the Fed decrease interest rates by 25 bps after the December 2026 meeting?","groupItemTitle":"25 bps decrease","outcomes":"[\"Yes\", \"No\"]","outcomePrices":"[\"0.0035\", \"0.9965\"]","clobTokenIds":"[\"77367448845023382525249480243608609306658725883285195065573683809293972009019\", \"23677896678650147625251750117853328843601853501710889530409633595389256242910\"]","volume24hr":1466332.629345,"liquidityNum":662012.1378,"endDate":"2026-12-09T23:59:00Z","oneDayPriceChange":0.001,"active":true,"closed":false,"acceptingOrders":true},{"id":"3215007","question":"Will there be no change in Fed interest rates after the December 2026 meeting?","groupItemTitle":"No change","outcomes":"[\"Yes\", \"No\"]","outcomePrices":"[\"0.0855\", \"0.9145\"]","clobTokenIds":"[\"42865728742506860386768556888821101266630139112044622335353850919229585308601\", \"8077351031134730167836761678618167504307708651130165095377248922919635337796\"]","volume24hr":944171.1502,"liquidityNum":472084.19517,"endDate":"2026-12-09T23:59:00Z","oneDayPriceChange":0.0565,"active":true,"closed":false,"acceptingOrders":true},{"id":"3215008","question":"Will the Fed increase interest rates by 25 bps after the December 2026 meeting?","groupItemTitle":"25 bps increase","outcomes":"[\"Yes\", \"No\"]","outcomePrices":"[\"0.885\", \"0.115\"]","clobTokenIds":"[\"111662129652828266889360374468657435151479595863413519836161861837506140152890\", \"94483965432909797688470702512207472940215538148754820061518518664128018848687\"]","volume24hr":728691.6249,"liquidityNum":799053.6382,"endDate":"2026-12-09T23:59:00Z","oneDayPriceChange":-0.04,"active":true,"closed":false,"acceptingOrders":true},{"id":"3215009","question":"Will the Fed increase interest rates by 50+ bps after the December 2026 meeting?","groupItemTitle":"50+ bps increase","outcomes":"[\"Yes\", \"No\"]","outcomePrices":"[\"0.018\", \"0.982\"]","clobTokenIds":"[\"35090254409399344650860070211816464534198960801264823587796928404808383727584\", \"17037715451587457598270390992151934195448806241696976473961259598235638233970\"]","volume24hr":517433.58586100006,"liquidityNum":744556.52498,"endDate":"2026-12-09T23:59:00Z","oneDayPriceChange":-0.0265,"active":true,"closed":false,"acceptingOrders":true}]},
  fedHike: {"id":"1034268","slug":"another-fed-rate-hike-in-2026","title":"Another Fed rate hike in 2026?","endDate":"2026-12-10T04:59:00Z","liquidity":134900.79798,"volume24hr":93915.71372,"negRisk":false,"active":true,"closed":false,"description":"This market will resolve to “Yes” if the upper bound of the target federal funds rate is increased at any point between September 17, 2026 and the completion of","tags":[{"id":"159","slug":"fed"},{"id":"100328","slug":"economy"},{"id":"100196","slug":"fed-rates"},{"id":"105614","slug":"cpi-release"},{"id":"101250","slug":"macro-single"},{"id":"101800","slug":"economic-policy"},{"id":"104088","slug":"kevin-warsh"}],"markets":[{"id":"4620900","question":"Another Fed rate hike in 2026?","outcomes":"[\"Yes\", \"No\"]","outcomePrices":"[\"0.9145\", \"0.0855\"]","clobTokenIds":"[\"834988939366537589681339435844742816680296103724655311351481456389958777625\", \"51699731593220798404378104978434018325263546766663573208722653674626387696963\"]","volume24hr":93915.71372,"liquidityNum":133008.98723,"endDate":"2026-12-10T04:59:00Z","oneDayPriceChange":-0.054,"active":true,"closed":false,"acceptingOrders":true}]},
  fedCuts: {"id":"51456","slug":"how-many-fed-rate-cuts-in-2026","title":"How many Fed rate cuts in 2026?","endDate":"2027-01-01T04:59:00Z","liquidity":3360610.29841,"volume24hr":72173.615186,"negRisk":true,"active":true,"closed":false,"description":"This market will resolve according to the exact amount of cuts of 25 basis points in 2026 by the Fed (including any cuts made during the December meeting).\n\nEme","tags":[{"id":"103151","slug":"rewards-200-4pt5-50"},{"id":"100196","slug":"fed-rates"},{"id":"101800","slug":"economic-policy"},{"id":"159","slug":"fed"},{"id":"107","slug":"business"},{"id":"100328","slug":"economy"},{"id":"120","slug":"finance"},{"id":"104088","slug":"kevin-warsh"}],"markets":[{"id":"616902","question":"Will no Fed rate cuts happen in 2026?","groupItemTitle":"0 (0 bps)","outcomes":"[\"Yes\", \"No\"]","outcomePrices":"[\"0.9845\", \"0.0155\"]","clobTokenIds":"[\"12403602920039269077597917340921667997547115084613238528792639013246536343316\", \"21294592205022969346730955103773391901993330222644504059576935265667917187903\"]","volume24hr":30232.213568999996,"liquidityNum":176610.55956,"endDate":"2027-01-01T04:59:00Z","oneDayPriceChange":0.002,"active":true,"closed":false,"acceptingOrders":true},{"id":"616903","question":"Will 1 Fed rate cut happen in 2026?","groupItemTitle":"1 (25 bps)","outcomes":"[\"Yes\", \"No\"]","outcomePrices":"[\"0.0035\", \"0.9965\"]","clobTokenIds":"[\"113379839734351069617987084078322474966003108854908079701423911002443710490196\", \"48058805012599375970268777474956242772204241523361869981040579395242001094965\"]","volume24hr":24392.185001000005,"liquidityNum":209305.28843,"endDate":"2027-01-01T04:59:00Z","oneDayPriceChange":-0.0075,"active":true,"closed":false,"acceptingOrders":true},{"id":"616904","question":"Will 2 Fed rate cuts happen in 2026?","groupItemTitle":"2 (50 bps)","outcomes":"[\"Yes\", \"No\"]","outcomePrices":"[\"0.0045\", \"0.9955\"]","clobTokenIds":"[\"72535544017897924722695722172278828562733090748474862987195303914909938482758\", \"81407142104509110921187520775072626840789848613047331773172953370174825669358\"]","volume24hr":8117.323615999999,"liquidityNum":107464.88317,"endDate":"2027-01-01T04:59:00Z","oneDayPriceChange":0.003,"active":true,"closed":false,"acceptingOrders":true},{"id":"616905","question":"Will 3 Fed rate cuts happen in 2026?","groupItemTitle":"3 (75 bps)","outcomes":"[\"Yes\", \"No\"]","outcomePrices":"[\"0.0015\", \"0.9985\"]","clobTokenIds":"[\"95835705062472305459663741402900736177330733688944910993896545106260819635212\", \"52125994957619926233854688437715340370114575617673092175221127058976458963420\"]","volume24hr":5869.462999999999,"liquidityNum":238018.22589,"endDate":"2027-01-01T04:59:00Z","active":true,"closed":false,"acceptingOrders":true}]},
  inflationHigh: {"id":"80773","slug":"how-high-will-inflation-get-in-2026","title":"How high will inflation get in 2026?","endDate":"2027-02-01T04:59:00Z","liquidity":93284.49614,"volume24hr":5129.605085,"negRisk":false,"active":true,"closed":false,"description":"This market will resolve to “Yes” if the Consumer Price Index (CPI) increased by greater than the listed percent over the 12 month period ending with any month in 2026 according to the monthly Bureau of Labor Statistics (BLS) reports.","tags":[{"id":"702","slug":"inflation"},{"id":"102000","slug":"macro-indicators"},{"id":"100328","slug":"economy"},{"id":"2","slug":"politics"}],"markets":[{"id":"2241741","question":"Will inflation reach more than 4.5% in 2026?","groupItemTitle":"Above 4.5%","outcomes":"[\"Yes\", \"No\"]","outcomePrices":"[\"0.0545\", \"0.9455\"]","clobTokenIds":"[\"74673761985513157199971989678705947308950428080518161992747749503329915181832\", \"21769847188346037859472757545480650964035482557504606259957008452341115862340\"]","volume24hr":1455.115085,"liquidityNum":32793.2613,"endDate":"2027-01-01T04:59:00Z","oneDayPriceChange":0.006,"active":true,"closed":false,"acceptingOrders":true},{"id":"680949","question":"Will inflation reach more than 3% in 2026?","groupItemTitle":"Above 3%","outcomes":"[\"Yes\", \"No\"]","outcomePrices":"[\"1\", \"0\"]","clobTokenIds":"[\"6478474356831359523032969262014082686922886129187075898439624325202312555669\", \"36378311265709846060859255962129667010780913173065483696749977329500251096213\"]","endDate":"2026-12-31T00:00:00Z","oneDayPriceChange":0.0145,"active":true,"closed":true,"acceptingOrders":false},{"id":"680950","question":"Will inflation reach more than 4% in 2026?","groupItemTitle":"Above 4%","outcomes":"[\"Yes\", \"No\"]","outcomePrices":"[\"1\", \"0\"]","clobTokenIds":"[\"77809380206760496358055332023206786694120788116551923604170177964424180121482\", \"106318720808383838350232661991142011357620427939736042423455604487806219988373\"]","endDate":"2026-12-31T00:00:00Z","oneDayPriceChange":0.02,"active":true,"closed":true,"acceptingOrders":false},{"id":"680951","question":"Will inflation reach more than 5% in 2026?","groupItemTitle":"Above 5%","outcomes":"[\"Yes\", \"No\"]","outcomePrices":"[\"0.031\", \"0.969\"]","clobTokenIds":"[\"72304052873611261335260464672644781804557218671425470569977240802446584805659\", \"11081619591501953852528312348772244656084481473875428225808210773881723232493\"]","volume24hr":3657.45,"liquidityNum":32699.96842,"endDate":"2027-01-01T04:59:00Z","oneDayPriceChange":0.0015,"active":true,"closed":false,"acceptingOrders":true},{"id":"680952","question":"Will inflation reach more than 6% in 2026?","groupItemTitle":"Above 6%","outcomes":"[\"Yes\", \"No\"]","outcomePrices":"[\"0.0095\", \"0.9905\"]","clobTokenIds":"[\"2994355092890753835421952142336847942524552167232147341214694471416589146406\", \"115633171192844413829178933967688137861383199420540398213776179560955354413016\"]","liquidityNum":6718.53989,"endDate":"2027-01-01T04:59:00Z","active":true,"closed":false,"acceptingOrders":true},{"id":"680953","question":"Will inflation reach more than 8% in 2026?","groupItemTitle":"Above 8%","outcomes":"[\"Yes\", \"No\"]","outcomePrices":"[\"0.0105\", \"0.9895\"]","clobTokenIds":"[\"58258390069175430583739342934793095317247919459371029992606946923807586356465\", \"31370790514255476984753308706114064577144633848443373130192326257576637404536\"]","volume24hr":17.04,"liquidityNum":5595.76564,"endDate":"2027-01-01T04:59:00Z","oneDayPriceChange":-0.0005,"active":true,"closed":false,"acceptingOrders":true},{"id":"680954","question":"Will inflation reach more than 10% in 2026?","groupItemTitle":"Above 10%","outcomes":"[\"Yes\", \"No\"]","outcomePrices":"[\"0.0095\", \"0.9905\"]","clobTokenIds":"[\"767313090619807826078795132250383167293948459067280703809263365919638960162\", \"10153831923325880603381379908339829878083120649911689146876869023280998215166\"]","liquidityNum":15002.68921,"endDate":"2027-01-01T04:59:00Z","active":true,"closed":false,"acceptingOrders":true},{"id":"1665896","question":"Will inflation reach more than 3.5% in 2026?","groupItemTitle":"Above 3.5%","outcomes":"[\"Yes\", \"No\"]","outcomePrices":"[\"1\", \"0\"]","clobTokenIds":"[\"110773817950849039587117814239345113446666563282132134483524560374665145060775\", \"106535938036992770383536755660055701112562193738748863699791421558824515235213\"]","endDate":"2026-12-31T00:00:00Z","oneDayPriceChange":0.0005,"active":true,"closed":true,"acceptingOrders":false}]},
  inflationNov: {"id":"1376034","slug":"november-inflation-us-annual","title":"November Inflation US - Annual","endDate":"2026-12-10T13:30:00Z","liquidity":51293.86511,"volume24hr":1694.538248,"negRisk":true,"active":true,"closed":false,"description":"This is a market about inflation over the 12-month period ending November 2026, before seasonal adjustment, as reported by the Bureau of Labor Statistics.\n\nThis","tags":[{"id":"101701","slug":"cpi"},{"id":"106367","slug":"us-cpi"},{"id":"100328","slug":"economy"},{"id":"702","slug":"inflation"},{"id":"101757","slug":"recurring"},{"id":"105614","slug":"cpi-release"},{"id":"102000","slug":"macro-indicators"}],"markets":[{"id":"7004029","question":"Will annual inflation be 3.3% or less in November?","groupItemTitle":"≤3.3%","outcomes":"[\"Yes\", \"No\"]","outcomePrices":"[\"0.002\", \"0.998\"]","clobTokenIds":"[\"42598461525817146792953952193813644928334698325321505460685085428993863996611\", \"28710667074546573950967540555397588811536101095018347378351884076627178457770\"]","liquidityNum":6601.93778,"endDate":"2026-12-10T13:30:00Z","active":true,"closed":false,"acceptingOrders":true},{"id":"7004030","question":"Will annual inflation be 3.4% in November?","groupItemTitle":"3.4%","outcomes":"[\"Yes\", \"No\"]","outcomePrices":"[\"0.0175\", \"0.9825\"]","clobTokenIds":"[\"14231969509464220198803359490091521798731467999338926639275243675947659969439\", \"95170538089420372681759480465700135291158009125116891758875040461257764431373\"]","liquidityNum":3632.86541,"endDate":"2026-12-10T13:30:00Z","oneDayPriceChange":0.003,"active":true,"closed":false,"acceptingOrders":true},{"id":"7004031","question":"Will annual inflation be 3.5% in November?","groupItemTitle":"3.5%","outcomes":"[\"Yes\", \"No\"]","outcomePrices":"[\"0.058\", \"0.942\"]","clobTokenIds":"[\"55645450420723302355947936893665207844764883055449116615944435263168991838478\", \"77485661584747061182932515758598127421530523922850764620244458377545704249104\"]","volume24hr":296,"liquidityNum":3413.79869,"endDate":"2026-12-10T13:30:00Z","oneDayPriceChange":0.009,"active":true,"closed":false,"acceptingOrders":true},{"id":"7004032","question":"Will annual inflation be 3.6% in November?","groupItemTitle":"3.6%","outcomes":"[\"Yes\", \"No\"]","outcomePrices":"[\"0.215\", \"0.785\"]","clobTokenIds":"[\"108801808843957630892518475080958942738979506116730147226591829131762980620944\", \"93191758110398090603052725573714316463115317367731202069791867240124933758532\"]","volume24hr":1022.252468,"liquidityNum":4100.5759,"endDate":"2026-12-10T13:30:00Z","oneDayPriceChange":0.02,"active":true,"closed":false,"acceptingOrders":true},{"id":"7004033","question":"Will annual inflation be 3.7% in November?","groupItemTitle":"3.7%","outcomes":"[\"Yes\", \"No\"]","outcomePrices":"[\"0.4\", \"0.6\"]","clobTokenIds":"[\"114901947566435052802416400848533545441104385415956013176116037678874185030785\", \"55968055458145280998430382944906310592532096670223350504589044068004491213793\"]","volume24hr":300.90116399999994,"liquidityNum":7565.6992,"endDate":"2026-12-10T13:30:00Z","oneDayPriceChange":-0.035,"active":true,"closed":false,"acceptingOrders":true},{"id":"7004034","question":"Will annual inflation be 3.8% in November?","groupItemTitle":"3.8%","outcomes":"[\"Yes\", \"No\"]","outcomePrices":"[\"0.25\", \"0.75\"]","clobTokenIds":"[\"103437604128332501506666486915516025286582084769973396125121709280045808283505\", \"72044801929061800773090094324294945183845459534020875803036062256239762607710\"]","volume24hr":75.384616,"liquidityNum":3865.6768,"endDate":"2026-12-10T13:30:00Z","oneDayPriceChange":0.005,"active":true,"closed":false,"acceptingOrders":true},{"id":"7004035","question":"Will annual inflation be 3.9% in November?","groupItemTitle":"3.9%","outcomes":"[\"Yes\", \"No\"]","outcomePrices":"[\"0.07\", \"0.93\"]","clobTokenIds":"[\"8866711921557342574329228817085737025744557930760853954022837752438305086437\", \"6539500976732684629929035126926333924514158563784088535067132658233697589206\"]","liquidityNum":3741.0778,"endDate":"2026-12-10T13:30:00Z","oneDayPriceChange":0.005,"active":true,"closed":false,"acceptingOrders":true},{"id":"7004036","question":"Will annual inflation be 4.0% in November?","groupItemTitle":"4.0%","outcomes":"[\"Yes\", \"No\"]","outcomePrices":"[\"0.0065\", \"0.9935\"]","clobTokenIds":"[\"28138506079247773099260210190746933266054793575342263672146047656662709474344\", \"106356154892801072841520810094899981905309647437207748352956976814249991402595\"]","liquidityNum":4459.67909,"endDate":"2026-12-10T13:30:00Z","active":true,"closed":false,"acceptingOrders":true}]},
  inflationUk: {"id":"147587","slug":"uk-annual-inflation-in-2026","title":"U.K. Annual Inflation 2026","endDate":"2027-01-21T04:59:00Z","liquidity":21617.7157,"volume24hr":5728.940836,"negRisk":true,"active":true,"closed":false,"description":"This is a market about the variation of consumer prices in the U.K. over the 12-month period ending December 2026, before seasonal adjustment, as reported by th","tags":[{"id":"101757","slug":"recurring"},{"id":"102000","slug":"macro-indicators"},{"id":"101701","slug":"cpi"},{"id":"734","slug":"uk"},{"id":"100328","slug":"economy"},{"id":"702","slug":"inflation"}],"markets":[{"id":"1123353","question":"Will the UK’s 2026 inflation be less than 1.0%?","groupItemTitle":"<1.0%","outcomes":"[\"Yes\", \"No\"]","outcomePrices":"[\"0.008\", \"0.992\"]","clobTokenIds":"[\"8278400054994283414643627996877387171942329436952282522456942875882293984640\", \"90290180071863528715355408023540254326087284059883466004290068739175925302759\"]","volume24hr":171.2,"liquidityNum":2212.67488,"endDate":"2027-01-21T04:59:00Z","active":true,"closed":false,"acceptingOrders":true},{"id":"1123354","question":"Will the UK’s 2026 inflation be between 1.0% and 1.4%?","groupItemTitle":"1.0–1.4%","outcomes":"[\"Yes\", \"No\"]","outcomePrices":"[\"0.011\", \"0.989\"]","clobTokenIds":"[\"104432167795969373688738123891855345651912551578233373568941598820360603718220\", \"86071898437384429656444697960609292761118250264345863040012086550828831911092\"]","volume24hr":171.18,"liquidityNum":2475.6596,"endDate":"2027-01-21T04:59:00Z","oneDayPriceChange":-0.003,"active":true,"closed":false,"acceptingOrders":true},{"id":"1123355","question":"Will the UK’s 2026 inflation be between 1.5% and 1.9%?","groupItemTitle":"1.5–1.9%","outcomes":"[\"Yes\", \"No\"]","outcomePrices":"[\"0.0135\", \"0.9865\"]","clobTokenIds":"[\"54597398585696519666726300786636742374926026598965121825087019593343668964041\", \"107052798448977198838467996982626160998970908025307638113961387689097113942681\"]","volume24hr":186.18,"liquidityNum":2214.12223,"endDate":"2027-01-21T04:59:00Z","oneDayPriceChange":-0.008,"active":true,"closed":false,"acceptingOrders":true}]},
  clarity: {"id":"158505","slug":"clarity-act-signed-into-law-in-2026","title":"Clarity Act (H.R.3633) signed into law in 2026?","endDate":"2027-01-01T05:00:00Z","liquidity":242490.85277,"volume24hr":495874.2950799999,"active":true,"closed":false,"description":"This market will resolve to \"Yes\" if the Digital Asset Market Clarity Act of 2025 (H.R.3633) is passed by both chambers of the U.S. Congress and signed into law","tags":[{"id":"21","slug":"crypto"},{"id":"126","slug":"trump"},{"id":"2","slug":"politics"},{"id":"531","slug":"us-law"},{"id":"105292","slug":"crypto-legal"},{"id":"105797","slug":"clarity-act"}],"markets":[{"id":"1163699","question":"Clarity Act (H.R.3633) signed into law in 2026?","groupItemTitle":"","outcomes":"[\"Yes\", \"No\"]","outcomePrices":"[\"0.0045\", \"0.9955\"]","clobTokenIds":"[\"35198549486569600595408965368290795524428922595732253580266052028158040373233\", \"29633826701713552120011280893309822625942861174174976276686142480636225243753\"]","volume24hr":495874.2950799999,"liquidityNum":241899.05389,"endDate":"2027-01-01T05:00:00Z","oneDayPriceChange":-0.013,"active":true,"closed":false,"acceptingOrders":true}]},
  btcDaily: {"id":"1429264","slug":"what-price-will-bitcoin-hit-on-november-20-2026","title":"What price will Bitcoin hit on November 20?","endDate":"2026-11-21T05:00:00Z","liquidity":239701.47632,"volume24hr":956432.619973,"negRisk":false,"active":true,"closed":false,"description":"What price will Bitcoin hit on November 20?","tags":[{"id":"21","slug":"crypto"},{"id":"1312","slug":"crypto-prices"},{"id":"101757","slug":"recurring"},{"id":"102169","slug":"hide-from-new"},{"id":"235","slug":"bitcoin"},{"id":"102281","slug":"daily"},{"id":"102133","slug":"today"},{"id":"102134","slug":"hit-price"}],"markets":[{"id":"7189797","question":"Will Bitcoin reach $69,000 on November 20?","groupItemTitle":"↑ 69,000","outcomes":"[\"Yes\", \"No\"]","outcomePrices":"[\"0.0005\", \"0.9995\"]","clobTokenIds":"[\"109456206302950534888065630281205324345898368766327868106825185943271865585652\", \"72488693602612357009500023583450113937262344669776662313394193612181714527303\"]","volume24hr":2319.7717260000004,"liquidityNum":32832.25474,"endDate":"2026-11-21T05:00:00Z","active":true,"closed":false,"acceptingOrders":true},{"id":"7189798","question":"Will Bitcoin reach $68,000 on November 20?","groupItemTitle":"↑ 68,000","outcomes":"[\"Yes\", \"No\"]","outcomePrices":"[\"0.0005\", \"0.9995\"]","clobTokenIds":"[\"101221771028244278043727214152692855513772719644720428176167484672410921140102\", \"107130510440038924853322459450562853827139117610177137914949079414394609294874\"]","volume24hr":22339.734066,"liquidityNum":32229.3602,"endDate":"2026-11-21T05:00:00Z","active":true,"closed":false,"acceptingOrders":true},{"id":"7189799","question":"Will Bitcoin reach $67,000 on November 20?","groupItemTitle":"↑ 67,000","outcomes":"[\"Yes\", \"No\"]","outcomePrices":"[\"0.0005\", \"0.9995\"]","clobTokenIds":"[\"43883257309218378332995850152532272906309902343822303456741688475643806730838\", \"21821355537220571324694484723318723158966271800399229923821682207379064176700\"]","volume24hr":38638.904137,"liquidityNum":31159.1339,"endDate":"2026-11-21T05:00:00Z","active":true,"closed":false,"acceptingOrders":true}]},
  election: {"id":"31552","slug":"presidential-election-winner-2028","title":"Presidential Election Winner 2028","endDate":"2028-11-08T04:59:00Z","liquidity":52623420.91658,"volume24hr":409239.658828,"negRisk":true,"active":true,"closed":false,"description":"The 2028 US Presidential Election is scheduled to take place on November 7, 2028.\n\nThis market will resolve to the person who wins the 2028 US Presidential Elec","tags":[{"id":"102886","slug":"president"},{"id":"165","slug":"united-states"},{"id":"1101","slug":"us-presidential-election"},{"id":"144","slug":"elections"},{"id":"2","slug":"politics"},{"id":"101206","slug":"world-elections"},{"id":"1597","slug":"global-elections"},{"id":"102458","slug":"earn-4"},{"id":"104743","slug":"main-election"},{"id":"103123","slug":"parent-for-derivative"},{"id":"106552","slug":"2028-election"}],"markets":[{"id":"561229","question":"Will JD Vance win the 2028 US Presidential Election?","groupItemTitle":"JD Vance","outcomes":"[\"Yes\", \"No\"]","outcomePrices":"[\"0.1465\", \"0.8535\"]","clobTokenIds":"[\"16040015440196279900485035793550429453516625694844857319147506590755961451627\", \"94476829201604408463453426454480212459887267917122244941405244686637914508323\"]","volume24hr":109829.96835899999,"liquidityNum":688696.35227,"endDate":"2028-11-08T04:59:00Z","oneDayPriceChange":-0.008,"active":true,"closed":false,"acceptingOrders":true},{"id":"561234","question":"Will Marco Rubio win the 2028 US Presidential Election?","groupItemTitle":"Marco Rubio","outcomes":"[\"Yes\", \"No\"]","outcomePrices":"[\"0.0955\", \"0.9045\"]","clobTokenIds":"[\"11171618905857319805355893398009978356002287408842633593535559412449299952250\", \"65892530750232246342273648992064742042382898919201083513241874070914353628268\"]","volume24hr":34226.387505,"liquidityNum":342126.87114,"endDate":"2028-11-08T04:59:00Z","oneDayPriceChange":0.002,"active":true,"closed":false,"acceptingOrders":true},{"id":"561261","question":"Will Jon Ossoff win the 2028 US Presidential Election?","groupItemTitle":"Jon Ossoff","outcomes":"[\"Yes\", \"No\"]","outcomePrices":"[\"0.1685\", \"0.8315\"]","clobTokenIds":"[\"110102705199530588976777616718115948005824665233400132417374621750887344831757\", \"98394838816403247684221016468696784125095120854407803889228262583112436699261\"]","volume24hr":562.702801,"liquidityNum":206215.60076,"endDate":"2028-11-08T04:59:00Z","oneDayPriceChange":0.001,"active":true,"closed":false,"acceptingOrders":true},{"id":"561287","question":"Will Person AL win the 2028 US Presidential Election?","groupItemTitle":"Person AL","outcomes":"[\"Yes\", \"No\"]","clobTokenIds":"[\"31385472515655041098669339548684420296025584336025851541577982695549491601434\", \"14957796191304603186857905945152563536862551239965013439438564896855983252294\"]","volume24hr":0,"liquidityNum":0,"endDate":"2028-11-07T00:00:00Z","oneDayPriceChange":0,"active":false,"closed":false,"acceptingOrders":true}]},
};
// GET https://clob.polymarket.com/prices-history?market=<the "25 bps
// increase" token of the December event>&interval=1d&fidelity=30,
// 2026-11-21 04:32 UTC. 45 points; first 0.925, last 0.885.
const HISTORY: { history: { t: number; p: number }[] } = {"history":[{"t":1795150815,"p":0.925},{"t":1795152628,"p":0.925},{"t":1795154420,"p":0.925},{"t":1795156214,"p":0.925},{"t":1795158028,"p":0.925},{"t":1795159814,"p":0.925},{"t":1795161610,"p":0.925},{"t":1795163416,"p":0.925},{"t":1795165218,"p":0.925},{"t":1795167022,"p":0.925},{"t":1795168816,"p":0.925},{"t":1795170614,"p":0.925},{"t":1795172410,"p":0.925},{"t":1795174211,"p":0.925},{"t":1795176034,"p":0.925},{"t":1795177815,"p":0.925},{"t":1795179614,"p":0.925},{"t":1795181410,"p":0.925},{"t":1795183217,"p":0.925},{"t":1795185016,"p":0.925},{"t":1795186820,"p":0.925},{"t":1795188615,"p":0.925},{"t":1795190426,"p":0.915},{"t":1795192226,"p":0.915},{"t":1795194028,"p":0.905},{"t":1795195816,"p":0.895},{"t":1795199421,"p":0.905},{"t":1795203021,"p":0.915},{"t":1795204830,"p":0.895},{"t":1795206617,"p":0.895},{"t":1795210217,"p":0.895},{"t":1795212017,"p":0.895},{"t":1795213812,"p":0.895},{"t":1795215627,"p":0.895},{"t":1795217415,"p":0.895},{"t":1795219224,"p":0.895},{"t":1795221016,"p":0.895},{"t":1795222826,"p":0.895},{"t":1795224614,"p":0.895},{"t":1795226452,"p":0.895},{"t":1795228246,"p":0.895},{"t":1795231856,"p":0.895},{"t":1795233625,"p":0.895},{"t":1795235426,"p":0.885},{"t":1795235546,"p":0.885}]};
/** A moment just after the recordings. */
const NOW = Date.parse("2026-11-21T04:36:00Z");
const HIKE_TOKEN = (JSON.parse(FIXTURES.fedDecision.markets[3].clobTokenIds as string) as string[])[0];

const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
/** A synthetic variant of a recorded event. */
const edit = (key: string, change: (e: Ev) => void): Ev => {
  const e = clone(FIXTURES[key]);
  change(e);
  return e;
};
const cand = (e: unknown) => candidateFromEvent(e, NOW);

// ── Parsing ─────────────────────────────────────────────────────────────
check(
  "parse: a JSON-encoded string list and a plain array both parse",
  JSON.stringify(parseList('["0.885", "0.115"]')) === '["0.885","0.115"]' && parseList(["Yes", "No"])?.length === 2,
  JSON.stringify(parseList('["0.885", "0.115"]'))
);
check(
  "parse: anything else is null, never a throw",
  [undefined, null, 12, "", "Yes,No", '{"a":1}', "[oops"].every((v) => parseList(v) === null),
  "7 shapes"
);
check(
  "parse: numbers come from numbers or numeric strings only",
  num("0.885") === 0.885 && num(3) === 3 && num("") === null && num("abc") === null && num(null) === null && num(NaN) === null,
  `${num("0.885")}`
);
check("parse: the recorded prices are strings inside the JSON", typeof FIXTURES.fedDecision.markets[0].outcomePrices === "string", typeof FIXTURES.fedDecision.markets[0].outcomePrices);

// ── Outcome choice ──────────────────────────────────────────────────────
{
  const c = cand(FIXTURES.fedDecision);
  check(
    "outcome: a multi-outcome rate decision shows its most likely outcome, named",
    !!c && c.question === "Fed Decision in December?" && c.outcome === "25 bps increase" && c.probability === 0.885 && c.changePts24h === -4,
    `${c?.outcome} ${c?.probability} ${c?.changePts24h}`
  );
  check("outcome: its token is the one the history was recorded for", c?.tokenId === HIKE_TOKEN, `${c?.tokenId?.slice(0, 12)}…`);
  check("outcome: the link is the event page on the venue", c?.url === "https://polymarket.com/event/fed-decision-in-december-20260729232808632", `${c?.url}`);
  check("outcome: the event's whole 24-hour volume is the figure", c?.volume24hUsd === 4052140.8476430005 && c?.endsAt === Date.parse("2026-12-09T23:59:00Z"), `${c?.volume24hUsd}`);
}
{
  const c = cand(FIXTURES.fedHike);
  check(
    "outcome: a Yes/No market shows Yes",
    !!c && c.question === "Another Fed rate hike in 2026?" && c.outcome === "Yes" && c.probability === 0.9145 && c.changePts24h === -5.4,
    `${c?.outcome} ${c?.probability} ${c?.changePts24h}`
  );
}
{
  const c = cand(FIXTURES.inflationHigh);
  check(
    "outcome: a ladder of separate questions shows its most traded OPEN one; closed markets are passed over",
    !!c && c.question === "Will inflation reach more than 5% in 2026?" && c.outcome === "Yes" && c.probability === 0.031 && c.changePts24h === 0.15,
    `${c?.question} ${c?.probability} ${c?.changePts24h}`
  );
  const closedOnly = edit("inflationHigh", (e) => (e.markets = e.markets.filter((m) => m.closed === true)));
  check("closed: an event whose markets are all closed is not shown", closedOnly.markets.length === 3 && cand(closedOnly) === null, `${closedOnly.markets.length} closed markets → null`);
}
{
  const c = cand(FIXTURES.election);
  const placeholder = FIXTURES.election.markets.find((m) => m.outcomePrices === undefined);
  check(
    "missing fields: a placeholder market with no prices is ignored, the rest still read",
    !!placeholder && !!c && c.outcome === "Jon Ossoff" && c.probability === 0.1685,
    `${c?.outcome} ${c?.probability}`
  );
}
{
  const flipped = edit("clarity", (e) => {
    e.markets[0].outcomes = '["Up", "Down"]';
    delete e.markets[0].groupItemTitle;
  });
  const c = cand(flipped);
  check(
    "outcome: a two-sided market without a Yes shows the likelier side by name, with the mirrored change",
    !!c && c.outcome === "Down" && c.probability === 0.9955 && c.changePts24h === 1.3,
    `${c?.outcome} ${c?.probability} ${c?.changePts24h}`
  );
}

// ── What is not shown ───────────────────────────────────────────────────
check("floor: zero 24-hour volume is not shown", cand(edit("fedHike", (e) => (e.volume24hr = 0))) === null, "null");
check("floor: volume under $1,000 is not shown", cand(edit("fedHike", (e) => (e.volume24hr = 999))) === null, "null");
check("floor: liquidity under $10,000 is not shown", cand(edit("fedHike", (e) => (e.liquidity = 9_999))) === null, "null");
check("floor: a missing volume is not read as enough", cand(edit("fedHike", (e) => delete e.volume24hr)) === null, "null");
check("closed: a closed event is not shown", cand(edit("fedHike", (e) => (e.closed = true))) === null, "null");
check("closed: a closed market is not shown", cand(edit("fedHike", (e) => (e.markets[0].closed = true))) === null, "null");
check("ended: a market past its end date is not shown", cand(edit("fedHike", (e) => (e.markets[0].endDate = "2026-11-20T00:00:00Z"))) === null, "null");
check("strike ladder: the recorded daily Bitcoin ladder is skipped by its tags", cand(FIXTURES.btcDaily) === null, "null");
check(
  "malformed: broken price text, a length mismatch and a price above 1 are each dropped",
  ['["0.9", oops', '["0.9"]', '["1.4", "-0.4"]'].every((p) => cand(edit("fedHike", (e) => (e.markets[0].outcomePrices = p))) === null),
  "3 shapes → null"
);
check(
  "ids: a slug or token that fails the pattern never reaches a URL",
  cand(edit("fedHike", (e) => (e.slug = "../../evil?x=1"))) === null &&
    cand(edit("fedHike", (e) => (e.markets[0].clobTokenIds = '["12&market=3", "4"]')))?.tokenId === null,
  "slug → null, token → no history request"
);
check("junk: non-objects are null, never a throw", [null, undefined, 4, "x", [], {}].every((v) => cand(v) === null), "6 shapes");

// ── Topic and direction rule ────────────────────────────────────────────
check(
  "topic: the tag table, first match in priority order",
  classifyTopic(["economy", "fed-rates"]) === "fed" && classifyTopic(["cpi", "economy"]) === "inflation" && classifyTopic(["politics", "elections"]) === "election" && classifyTopic(["bitcoin"]) === "crypto" && classifyTopic(["economy"]) === "other" && classifyTopic([]) === "other",
  "fed / inflation / election / crypto / other"
);
{
  const hike = cand(FIXTURES.fedDecision);
  check("rule: a hike outcome leans down, with its sentence", hike?.topic === "fed" && hike.lean === "down" && hike.leanRule === RULE_HIKE, `${hike?.lean} — ${hike?.leanRule}`);
  // Synthetic: the recorded event with the prices of two outcomes swapped,
  // so "25 bps decrease" becomes the most likely one.
  const cut = cand(
    edit("fedDecision", (e) => {
      const [a, b] = [e.markets[1].outcomePrices, e.markets[3].outcomePrices];
      e.markets[1].outcomePrices = b;
      e.markets[3].outcomePrices = a;
    })
  );
  check("rule: a cut outcome leans up, with its sentence", cut?.outcome === "25 bps decrease" && cut.lean === "up" && cut.leanRule === RULE_CUT, `${cut?.outcome}: ${cut?.lean} — ${cut?.leanRule}`);
  const yesHike = cand(FIXTURES.fedHike);
  check("rule: a Yes/No hike question leans down", yesHike?.lean === "down" && yesHike.leanRule === RULE_HIKE, `${yesHike?.lean}`);
  const fed = (question: string, outcomeLabel: string | null = null) => leanFor({ topic: "fed", question, outcomeLabel, isYes: true }).lean;
  check("rule: a Yes/No cut question leans up", fed("Will the Fed cut rates in March?") === "up" && fed("Will the Fed lower interest rates by June?") === "up", `${fed("Will the Fed cut rates in March?")}`);
  check(
    "rule: unsure wording is null — negation, a count, both words, no change, a rate level, a parlay",
    fed("Will no Fed rate cuts happen in 2026?") === null &&
      fed("How many Fed rate cuts in 2026?") === null &&
      fed("Will the Fed cut or hike in March?") === null &&
      fed("Fed Decision in December?", "No change") === null &&
      fed("How many Fed rate cuts in 2026?", "0 (0 bps)") === null &&
      fed("What will the Fed rate be?", "4.00%") === null &&
      fed("Fed decisions (Sep–Dec)", "Hike–Pause–Hike") === null &&
      leanFor({ topic: "fed", question: "Will the Fed cut rates in March?", outcomeLabel: null, isYes: false }).lean === null,
    "8 wordings → null"
  );
  // The Yes/No rule is a whitelist of sentence shapes. Each of these has the
  // word "cut", "hike", "raise" or "increase" in it and none is the rule:
  // reversed, conditional, counted, quoted, another subject, another bank,
  // an emergency move, a zero-sized move.
  const notTheRule = [
    "Will 0 Fed rate cuts happen in 2026?",
    "Will the Fed end its rate cuts in 2027?",
    "Will the Fed skip a rate cut in January?",
    "Will the Fed fail to cut rates in March?",
    "Will the Fed delay rate cuts until 2028?",
    "Will Trump fire Powell if the Fed refuses to cut?",
    "Will any FOMC member dissent against a rate cut in December?",
    "Will the Fed cut rates less than 50 bps in 2027?",
    "Will the ECB cut rates before the Fed?",
    "Will the Fed cut rates before the ECB?",
    'Will Powell say "rate cut" during the December press conference?',
    "Will the Fed reverse its rate hike by March?",
    'Will Powell say "Hike" 5+ times during the press conference?',
    "Will the Fed increase its balance sheet in 2027?",
    "Will the Fed raise its inflation target?",
    "Will unemployment increase after the Fed meeting?",
    "Fed emergency rate cut before 2027?",
    "Will the Fed cut rates by 0 bps in March?",
    "Will the Fed cut rates if unemployment rises?",
    "Will the Fed cut rates and end QT in March?",
  ];
  const leaked = notTheRule.filter((q) => fed(q) !== null);
  check("rule: Fed wording that only contains the keywords is null", leaked.length === 0, leaked.length === 0 ? `${notTheRule.length} wordings → null` : `LEAKED: ${leaked.join(" | ")}`);
  check(
    "rule: the Fed shapes that are the rule still read",
    fed("Will the Fed decrease interest rates by 25 bps after the December 2026 meeting?") === "up" &&
      fed("Will the Fed increase interest rates by 50+ bps after the December 2026 meeting?") === "down" &&
      fed("Will the Fed raise rates in 2027?") === "down" &&
      fed("Fed rate cut by March?") === "up" &&
      fed("Another Fed rate hike in 2026?") === "down",
    "5 wordings"
  );
  check("rule: a zero-sized outcome label is null, a sized one reads", fed("Fed Decision in December?", "0 bps cut") === null && fed("Fed Decision in December?", "0 bps hike") === null && fed("Fed Decision in December?", "50+ bps decrease") === "up", "0 bps → null, 50+ bps decrease → up");
  {
    // Synthetic: the recorded decision event with the outcome names removed,
    // as the venue does send (groupItemTitle null or ""). The row must then
    // be shown under the leg's own wording, never "<event title> — Yes".
    const unnamed = cand(edit("fedDecision", (e) => e.markets.forEach((mk) => (mk.groupItemTitle = ""))));
    check(
      "outcome: an exclusive leg with no name is shown under its own question",
      unnamed?.outcome === "Yes" && unnamed.question === "Will the Fed increase interest rates by 25 bps after the December 2026 meeting?" && unnamed.lean === "down",
      `${unnamed?.question} — ${unnamed?.outcome}: ${unnamed?.lean}`
    );
  }
  const cuts = cand(FIXTURES.fedCuts);
  check("rule: the recorded count-of-cuts event has no lean", cuts?.outcome === "0 (0 bps)" && cuts.lean === null && cuts.leanRule === null, `${cuts?.outcome}: ${cuts?.lean}`);
}
{
  const high = cand(FIXTURES.inflationHigh);
  check("rule: a higher-inflation threshold question leans down", high?.topic === "inflation" && high.lean === "down" && high.leanRule === RULE_INFLATION_HIGH, `${high?.lean} — ${high?.leanRule}`);
  const bucket = cand(FIXTURES.inflationNov);
  check("rule: an inflation bucket (an exact print) has no lean", bucket?.topic === "inflation" && bucket.outcome === "3.7%" && bucket.probability === 0.4 && bucket.lean === null, `${bucket?.outcome} ${bucket?.probability}: ${bucket?.lean}`);
  const low = leanFor({ topic: "inflation", question: "Will CPI come in below 3% in December?", outcomeLabel: null, isYes: true });
  check("rule: a lower-inflation threshold question leans up", low.lean === "up", `${low.lean}`);
  const inf = (question: string) => leanFor({ topic: "inflation", question, outcomeLabel: null, isYes: true }).lean;
  // Inflation falling, a threshold on something else, a condition, a miss:
  // each has a comparator word in it and none is a threshold on the print.
  const notAPrint = [
    "Will year-over-year CPI inflation drop in November?",
    "Will inflation fall over the next three months?",
    "Will US inflation avoid going above 4% in 2027?",
    "Will inflation fail to drop below 3%?",
    "Will Bitcoin be above $100k after the CPI release?",
    "Will the Fed cut rates if CPI is above 3%?",
    "Will core CPI miss expectations of above 0.3%?",
    "Will inflation be above 3% and below 4% in 2026?",
    "Will annual inflation be 3.3% or less in November?",
    "Will inflation stay above 3% in 2026?",
    "Will China’s CPI increase by ≤0.4% over the 12 month period ending in November 2026?",
  ];
  const leakedInf = notAPrint.filter((q) => inf(q) !== null);
  check("rule: inflation wording that only contains a comparator is null", leakedInf.length === 0, leakedInf.length === 0 ? `${notAPrint.length} wordings → null` : `LEAKED: ${leakedInf.join(" | ")}`);
  check(
    "rule: the inflation shapes that are the rule still read",
    inf("Will inflation reach more than 5% in 2026?") === "down" && inf("Will inflation exceed 3% in 2026?") === "down" && inf("Will core CPI be above 0.3% in December?") === "down" && inf("Will CPI come in below 3%?") === "up" && inf("Will US inflation be under 2.5% in 2027?") === "up",
    "5 wordings"
  );
  const uk = cand(FIXTURES.inflationUk);
  check("rule: another country's inflation market is kept as 'other', with no lean", uk?.topic === "other" && uk.lean === null, `${uk?.topic}: ${uk?.lean}`);
}
{
  const el = cand(FIXTURES.election);
  check("rule: an election has no lean and no rule", el?.topic === "election" && el.lean === null && el.leanRule === null, `${el?.topic}: ${el?.lean}`);
  const cr = cand(FIXTURES.clarity);
  check("rule: a crypto-wide question has no lean", cr?.topic === "crypto" && cr.outcome === "Yes" && cr.lean === null, `${cr?.topic}: ${cr?.lean}`);
  check("rule: a cut-worded question outside the Fed topic has no lean", leanFor({ topic: "other", question: "Will the Bank of Canada cut rates?", outcomeLabel: null, isYes: true }).lean === null, "null");
}

// ── Ranking ─────────────────────────────────────────────────────────────
{
  const all = Object.values(FIXTURES);
  const ranked = rankCandidates([...all].reverse(), NOW);
  const got = ranked.map((c) => `${c.topic}:${Math.round(c.volume24hUsd ?? -1)}`).join(" ");
  check(
    "rank: fed, inflation, election, crypto, other; 24-hour volume inside a topic",
    got === "fed:4052141 fed:93916 fed:72174 inflation:3657 inflation:1695 election:409240 crypto:495874 other:5729",
    got
  );
  check("rank: the same event listed under two tags appears once", rankCandidates([...all, ...all], NOW).length === ranked.length, `${ranked.length}`);

  // Synthetic: many copies with different slugs and volumes.
  const many: Ev[] = [];
  const copies = (key: string, n: number) => {
    for (let i = 0; i < n; i += 1) many.push(edit(key, (e) => ((e.slug = `${key.toLowerCase()}-${i}`), (e.volume24hr = 50_000 + i))));
  };
  copies("fedHike", 8);
  copies("inflationNov", 5);
  copies("election", 4);
  copies("clarity", 4);
  copies("inflationUk", 3);
  const capped = rankCandidates(many, NOW);
  const count = (t: string) => capped.filter((c) => c.topic === t).length;
  check(
    "rank: capped at 12, with the per-topic caps",
    capped.length === MAX_MARKETS && (["fed", "inflation", "election", "crypto", "other"] as const).every((t) => count(t) === TOPIC_CAP[t]),
    `${capped.length}: fed ${count("fed")}, inflation ${count("inflation")}, election ${count("election")}, crypto ${count("crypto")}, other ${count("other")}`
  );
  const fedOnly = rankCandidates(many.slice(0, 8), NOW);
  check("rank: spare room is handed back when other topics are empty", fedOnly.length === 8 && fedOnly[0].volume24hUsd === 50_007, `${fedOnly.length} fed rows`);
}

// ── History ─────────────────────────────────────────────────────────────
{
  const h = trimHistory(HISTORY, NOW);
  check("history: the recorded 24 hours read whole, oldest first", h.length === 45 && h[0] === 0.925 && h[44] === 0.885, `${h.length} points, ${h[0]} → ${h[44]}`);
  const long = { history: Array.from({ length: 100 }, (_, i) => ({ t: NOW / 1000 - (100 - i) * 600, p: i / 100 })) };
  const t = trimHistory(long, NOW);
  check("history: trimmed to the newest 48 points", t.length === MAX_HISTORY_POINTS && t[0] === 0.52 && t[47] === 0.99, `${t.length} points, ${t[0]} → ${t[47]}`);
  const old = { history: [{ t: NOW / 1000 - 3 * 86_400, p: 0.2 }, { t: NOW / 1000 - 3_600, p: 0.3 }, { t: NOW / 1000 - 60, p: 0.31 }] };
  check("history: points older than the last 24 hours are dropped", trimHistory(old, NOW).join() === "0.3,0.31", trimHistory(old, NOW).join());
  const messy = { history: [{ t: NOW / 1000 - 60, p: 0.4 }, { t: "x", p: 0.5 }, { t: NOW / 1000 - 120, p: 1.7 }, null, 7, { t: NOW / 1000 - 180 }, { t: NOW / 1000 - 240, p: "0.39" }] };
  check("history: malformed rows are dropped and the rest sorted", trimHistory(messy, NOW).join() === "0.39,0.4", trimHistory(messy, NOW).join());
  check("history: a reply of the wrong shape is empty, never invented", [null, 4, "x", {}, { history: "no" }, []].every((v) => trimHistory(v, NOW).length === 0), "6 shapes → []");
}

// ── The whole read, on a fake fetch ─────────────────────────────────────
interface Call {
  url: string;
  init: RequestInit | undefined;
}
const TAG_EVENTS: Record<string, Ev[]> = {
  fed: [FIXTURES.fedDecision, FIXTURES.fedHike, FIXTURES.fedCuts],
  inflation: [FIXTURES.inflationHigh, FIXTURES.inflationNov, FIXTURES.inflationUk],
  elections: [FIXTURES.election],
  crypto: [FIXTURES.clarity, FIXTURES.btcDaily],
  // The venue lists the Fed event under "economy" as well.
  economy: [FIXTURES.fedDecision],
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
function fakeFetch(override?: (url: URL) => Response | Promise<Response> | undefined) {
  const calls: Call[] = [];
  const impl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    calls.push({ url: url.toString(), init });
    const over = override?.(url);
    if (over) return over;
    if (url.host === "gamma-api.polymarket.com") return json({ events: TAG_EVENTS[url.searchParams.get("tag_slug") ?? ""] ?? [], next_cursor: null });
    if (url.host === "clob.polymarket.com") return json(url.searchParams.get("market") === HIKE_TOKEN ? HISTORY : { history: [] });
    throw new Error(`unexpected host ${url.host}`);
  }) as typeof fetch;
  return { impl, calls };
}
const now = () => NOW;

async function main() {
  {
    const { impl, calls } = fakeFetch();
    const r = await readPredictionMarkets({ fetch: impl, now });
    const m = r.feed?.markets ?? [];
    check("read: the recorded replies give eight rows and no errors", m.length === 8 && r.errors.length === 0 && r.feed?.asOf === NOW, `${m.length} rows, errors ${JSON.stringify(r.errors)}`);
    check("read: the first row is the Fed decision with its recorded 24-hour chart", m[0]?.outcome === "25 bps increase" && m[0].history.length === 45 && m[0].changePts24h === -4, `${m[0]?.outcome}, ${m[0]?.history.length} points`);
    check("read: a market with no history has an empty chart, not a made-up one", m.slice(1).every((x) => x.history.length === 0), "7 rows with []");
    check("read: the note names the source and the read time", r.feed?.note === "Odds from Polymarket, a public prediction market, read 04:36 UTC. Change and chart cover the last 24 hours.", `${r.feed?.note}`);
    check("read: rows carry no internal fields", m.every((x) => !("tokenId" in x) && !("venueChangePts" in x)), "tokenId / venueChangePts absent");
    const hosts = new Set(calls.map((c) => new URL(c.url).host));
    check("requests: only the two public hosts, one listing per topic", hosts.size === 2 && hosts.has("gamma-api.polymarket.com") && hosts.has("clob.polymarket.com") && calls.filter((c) => c.url.includes("/events/keyset")).length === TOPIC_QUERIES.length, [...hosts].join(", "));
    const sent = calls.map((c) => JSON.stringify(c.init?.headers ?? {}).toLowerCase()).join(" ");
    check("requests: GET only, no key, cookie or authorization header, no body", calls.every((c) => (c.init?.method ?? "GET") === "GET" && c.init?.body === undefined) && !/authorization|cookie|api-key|apikey/.test(sent), "clean");
  }
  {
    // Synthetic: the venue sends no one-day change; the move is then the
    // first-to-last move of the series it did send.
    const noChange = edit("fedDecision", (e) => e.markets.forEach((mk) => delete mk.oneDayPriceChange));
    const { impl } = fakeFetch((u) => (u.host.startsWith("gamma") ? json({ events: u.searchParams.get("tag_slug") === "fed" ? [noChange] : [] }) : undefined));
    const r = await readPredictionMarkets({ fetch: impl, now });
    check("change: without the venue's figure it is the move across the history read", r.feed?.markets[0]?.changePts24h === -4, `${r.feed?.markets[0]?.changePts24h}`);
    const { impl: bare } = fakeFetch((u) => (u.host.startsWith("gamma") ? json({ events: u.searchParams.get("tag_slug") === "fed" ? [noChange] : [] }) : json({ history: [] })));
    const r2 = await readPredictionMarkets({ fetch: bare, now });
    check("change: with neither it is null, never 0", r2.feed?.markets[0]?.changePts24h === null && r2.feed.markets[0].history.length === 0, `${r2.feed?.markets[0]?.changePts24h}`);
  }
  {
    const { impl } = fakeFetch(() => json({ error: "boom" }, 500));
    const r = await readPredictionMarkets({ fetch: impl, now });
    check("failure: HTTP 500 everywhere is feed null with a line per listing", r.feed === null && r.errors.length === TOPIC_QUERIES.length && r.errors[0].includes("HTTP 500"), r.errors[0]);
  }
  {
    const { impl } = fakeFetch(() => Promise.reject(new DOMException("The operation timed out.", "TimeoutError")));
    const r = await readPredictionMarkets({ fetch: impl, now });
    check("failure: a timeout is feed null, in plain words", r.feed === null && r.errors.every((e) => e.includes("timed out")), r.errors[0]);
  }
  {
    const { impl } = fakeFetch(() => new Response("<html>502 Bad Gateway</html>", { status: 200 }));
    const r = await readPredictionMarkets({ fetch: impl, now });
    check("failure: malformed JSON is feed null", r.feed === null && r.errors.every((e) => e.includes("not JSON")), r.errors[0]);
  }
  {
    const { impl } = fakeFetch(() => json(["not", "the", "shape"]));
    const r = await readPredictionMarkets({ fetch: impl, now });
    check("failure: JSON of the wrong shape is feed null", r.feed === null && r.errors.every((e) => e.includes("unexpected reply shape")), r.errors[0]);
  }
  {
    const thrower = (() => {
      throw new Error("fetch is broken");
    }) as unknown as typeof fetch;
    let threw = false;
    const r = await readPredictionMarkets({ fetch: thrower, now }).catch(() => ((threw = true), null));
    check("failure: a fetch that throws outright still never throws out of the reader", !threw && r?.feed === null && (r?.errors.length ?? 0) > 0, `${r?.errors[0]}`);
  }
  {
    const { impl } = fakeFetch((u) => (u.searchParams.get("tag_slug") === "elections" ? json({}, 500) : undefined));
    const r = await readPredictionMarkets({ fetch: impl, now });
    check("partial: one failed listing leaves the rest and names itself", r.feed?.markets.length === 7 && r.errors.length === 1 && r.errors[0].includes("elections"), `${r.feed?.markets.length} rows — ${r.errors[0]}`);
  }
  {
    const { impl } = fakeFetch((u) => (u.host.startsWith("clob") ? json({}, 500) : undefined));
    const r = await readPredictionMarkets({ fetch: impl, now });
    check("partial: failed history leaves the odds, drops the charts and says so", r.feed?.markets.length === 8 && r.feed.markets.every((x) => x.history.length === 0) && r.errors.length === 1 && r.errors[0].includes("8 of 8"), `${r.errors[0]}`);
    check("partial: with no chart drawn the note does not mention one", r.feed?.note === "Odds from Polymarket, a public prediction market, read 04:36 UTC. Change covers the last 24 hours.", `${r.feed?.note}`);
  }
  {
    const { impl } = fakeFetch((u) => (u.host.startsWith("gamma") ? json({ events: [] }) : undefined));
    const r = await readPredictionMarkets({ fetch: impl, now });
    check("empty: no active market is an empty list, which is not 'not connected'", r.feed !== null && r.feed.markets.length === 0 && r.errors.length === 0, `${r.feed?.markets.length} rows`);
  }

  // ── The market read's sixth signal ────────────────────────────────────
  // Synthetic bars and synthetic markets from here on.
  const bars: Bar[] = Array.from({ length: 80 }, (_, i) => {
    const close = 100 + i * 0.4 + Math.sin(i / 3) * 2;
    return { time: 1_700_000_000 + i * 3600, open: close - 0.2, high: close + 0.5, low: close - 0.6, close, volume: 1_000 };
  });
  const pm = (over: Partial<PredictionMarket>): PredictionMarket => ({
    id: `x:${over.question ?? "q"}:${over.outcome ?? "o"}`,
    question: "Fed Decision in December?",
    outcome: "25 bps decrease",
    probability: 0.5,
    changePts24h: 4,
    history: [],
    volume24hUsd: 1_000_000,
    endsAt: null,
    topic: "fed",
    lean: "up",
    leanRule: RULE_CUT,
    url: "https://polymarket.com/event/x",
    ...over,
  });
  const feedOf = (...markets: PredictionMarket[]): PredictionFeed => ({ markets, note: "synthetic", asOf: NOW });
  const base = { bars, liquidation: null, detections: null };

  const sum = Object.values(READ_WEIGHTS).reduce((s, w) => s + w, 0);
  check(
    "weights: the seven sum to 100 and liquidation is the largest",
    sum === 100 && Object.entries(READ_WEIGHTS).every(([k, w]) => k === "liquidation" || w < READ_WEIGHTS.liquidation) && READ_WEIGHTS.sentiment === 10,
    JSON.stringify(READ_WEIGHTS)
  );
  check(
    "definition: lists the seven weights and says what it is not",
    ["30", "20", "15", "prediction markets 10", "contrarian", "design choice", "not a forecast", "not a trade call"].every((w) => READ_DEFINITION.includes(w)),
    READ_DEFINITION
  );

  const without = readMarket(base);
  const sentimentOf = (p: PredictionFeed | null | undefined) => readMarket({ ...base, predictions: p }).factors.find((f) => f.key === "sentiment");
  // Seven signals since Fear and Greed joined; by weight, prediction markets
  // are still the sixth row (index 5), ahead of RSI.
  check("omitted: without predictions the sixth signal has no data", without.factors.length === 7 && without.factors[5].key === "sentiment" && without.factors[5].lean === null && without.factors[5].weight === 10, `${without.factors[5].lean} — ${without.factors[5].detail}`);
  check("omitted: null predictions are the same", sentimentOf(null)?.lean === null, `${sentimentOf(null)?.lean}`);

  const up = readMarket({ ...base, predictions: feedOf(pm({})) });
  check("sentiment: rising cut odds lean up", up.factors[5].lean === "up", `${up.factors[5].lean} — ${up.factors[5].detail}`);
  check(
    "sentiment: the sentence names the market and the move",
    up.factors[5].detail === `Odds of “25 bps decrease” (Fed Decision in December?) rose 4 points in 24 hours. ${RULE_CUT}`,
    up.factors[5].detail
  );
  const down = sentimentOf(feedOf(pm({ changePts24h: -4 })));
  check("sentiment: falling cut odds lean down", down?.lean === "down", `${down?.lean} — ${down?.detail}`);
  const hikeFalling = sentimentOf(feedOf(pm({ outcome: "25 bps increase", lean: "down", leanRule: RULE_HIKE, changePts24h: -4 })));
  check("sentiment: falling hike odds lean up", hikeFalling?.lean === "up", `${hikeFalling?.lean} — ${hikeFalling?.detail}`);
  const small = sentimentOf(feedOf(pm({ changePts24h: 0.9 })));
  check("sentiment: a move under 1 point is neutral", small?.lean === "neutral", `${small?.lean} — ${small?.detail}`);
  const unknown = sentimentOf(feedOf(pm({ changePts24h: null })));
  check("sentiment: an unknown change is no data, never 'did not move'", unknown?.lean === null && unknown.detail === "The 24-hour change is not available for the markets that have a direction rule.", `${unknown?.lean} — ${unknown?.detail}`);
  const nan = sentimentOf(feedOf(pm({ changePts24h: Number.NaN })));
  check("sentiment: a change that is not a number is no data", nan?.lean === null, `${nan?.lean}`);
  const unknownCoverage = readMarket({ ...base, predictions: feedOf(pm({ changePts24h: null })) });
  check("sentiment: an unknown change adds nothing to coverage or score", unknownCoverage.coverage === without.coverage && unknownCoverage.score === without.score, `${unknownCoverage.coverage} / ${unknownCoverage.score}`);
  const partKnown = sentimentOf(feedOf(pm({ changePts24h: null }), pm({ question: "second", changePts24h: 0.4 })));
  check("sentiment: one known sub-1-point change beside an unknown one is neutral", partKnown?.lean === "neutral", `${partKnown?.lean} — ${partKnown?.detail}`);
  const partMoved = sentimentOf(feedOf(pm({ changePts24h: null, volume24hUsd: 9_000_000 }), pm({ question: "second", changePts24h: -3 })));
  check("sentiment: an unknown change does not outvote a known move", partMoved?.lean === "down", `${partMoved?.lean} — ${partMoved?.detail}`);
  const noRule = sentimentOf(feedOf(pm({ topic: "election", lean: null, leanRule: null, changePts24h: 9 })));
  check("sentiment: no market with a rule is no data", noRule?.lean === null, `${noRule?.lean} — ${noRule?.detail}`);
  check("sentiment: an empty list is no data", sentimentOf(feedOf())?.lean === null, `${sentimentOf(feedOf())?.lean}`);
  const weighted = readSentiment(
    feedOf(pm({ question: "small", volume24hUsd: 10_000, changePts24h: 6 }), pm({ question: "big", outcome: "Yes", lean: "down", leanRule: RULE_HIKE, volume24hUsd: 900_000, changePts24h: 2 }))
  );
  check("sentiment: weighted by 24-hour volume, the heavier market decides and is the one named", weighted.lean === "down" && weighted.detail.startsWith("Odds of Yes on “big” rose 2 points"), `${weighted.lean} — ${weighted.detail}`);

  const rest = (r: ReturnType<typeof readMarket>) => JSON.stringify(r.factors.filter((f) => f.key !== "sentiment"));
  const others = without.factors.filter((f) => f.key !== "sentiment");
  check(
    "unchanged: the other six signals are identical with and without predictions",
    rest(without) === rest(up) && rest(without) === rest(readMarket({ ...base, predictions: null })) && others.length === 6,
    others.map((f) => `${f.key} ${f.lean} ${f.weight}`).join(", ")
  );
  check("coverage: the sixth signal adds its 10 only when it has data", up.coverage === without.coverage + 10, `${without.coverage} → ${up.coverage}`);

  // On the recorded replies, end to end: the December and "another hike"
  // markets both show hike odds falling, so the signal leans up.
  const { impl } = fakeFetch();
  const real = await readPredictionMarkets({ fetch: impl, now });
  const recorded = readSentiment(real.feed);
  check("recorded: falling hike odds on the recorded day lean up", recorded.lean === "up" && recorded.detail.startsWith("Odds of “25 bps increase” (Fed Decision in December?) fell 4 points"), `${recorded.lean} — ${recorded.detail}`);

  // ── The three rows the Signals card shows ───────────────────────────────
  // The rule is the strip's (pickTopMarkets); the feed's order is this file's.
  const { pickTopMarkets } = await import("./PredictionStrip");
  const ordered = [
    pm({ question: "Fed Decision in December?", topic: "fed" }),
    pm({ question: "How many Fed rate cuts in 2026?", topic: "fed" }),
    pm({ question: "November Inflation US", topic: "inflation" }),
    pm({ question: "Will Ethereum dip to $1,500?", topic: "crypto" }),
    pm({ question: "Will Bitcoin dip to $55,000?", topic: "crypto" }),
  ];
  const names = (list: PredictionMarket[]) => list.map((m) => m.question).join(" | ");
  const forBtc = pickTopMarkets(ordered, "BTC");
  check(
    "top three: the rate decision, the crypto question naming the coin on screen, then the feed's next",
    names(forBtc) === "Fed Decision in December? | Will Bitcoin dip to $55,000? | How many Fed rate cuts in 2026?",
    names(forBtc)
  );
  const forOther = pickTopMarkets(ordered, "DOGE");
  check(
    "top three: a coin no question names takes the feed's first crypto market",
    names(forOther) === "Fed Decision in December? | Will Ethereum dip to $1,500? | How many Fed rate cuts in 2026?",
    names(forOther)
  );
  check("top three: the same list gives the same three", names(pickTopMarkets(ordered, "BTC")) === names(forBtc), names(forBtc));
  const noCrypto = pickTopMarkets(ordered.slice(0, 3), "BTC");
  check("top three: a topic with no market gives its place to the feed's order", noCrypto.length === 3 && noCrypto[1].topic === "fed", names(noCrypto));
  check("top three: never more than three, never a duplicate, fewer when the feed is short", pickTopMarkets(ordered).length === 3 && new Set(forBtc).size === 3 && pickTopMarkets(ordered.slice(0, 2), "BTC").length === 2 && pickTopMarkets([], "BTC").length === 0, "3 / unique / 2 / 0");
  // The feed's order never depends on the order the listings arrived in.
  const fwd = rankCandidates(Object.values(FIXTURES), now()).map((c) => c.id).join(",");
  const rev = rankCandidates(Object.values(FIXTURES).reverse(), now()).map((c) => c.id).join(",");
  check("ranking: the same events in another arrival order give the same list", fwd === rev && fwd.length > 0, fwd);

  console.log(failed === 0 ? "\nAll checks passed." : `\n${failed} check(s) FAILED.`);
  if (failed > 0) process.exit(1);
}

void main();
