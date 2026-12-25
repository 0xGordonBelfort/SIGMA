// Shares outstanding, in millions, of the listed companies that trade as a perp
// and are not on the Stocks tab. The Stocks tab's own are in
// lib/stocks/companies.ts, and perpCap.ts looks there first.
//
// Read on 2026-12-25 from a broker's quote and checked twice: against each
// company's latest filing or, for the few without a recent one, a second
// published count (all within 7%, most to the share), and against the perp
// itself, whose price times these lands on the company's reported value.
// TSM and UMC are counted in American receipts, which is what their perps price:
// one stands for five shares.
//
// Left out because its sources count its shares differently: Blackstone (with
// or without its partnership units) and Accenture (with or without the shares it
// holds itself). Funds are left out too: theirs change every day.
//
// ⚠️ A stock split changes its row that same day, and buybacks move one by a
// few percent a year: read them again every quarter.

export const PERP_SHARES: Readonly<Record<string, number>> = {
  AAOI: 95.57,
  AMAT: 787.128,
  AMD: 1640.09,
  ANT: 13366.643,
  APP: 331.322,
  ARM: 1070,
  ASML: 385.418,
  BE: 295.657,
  BIRD: 11.986,
  BMNR: 626.451,
  CBRS: 243.003,
  CIEN: 141.751,
  CIFR: 456.365,
  COHR: 196.959,
  CRDO: 189.092,
  CRWD: 1030.6,
  CRWV: 563.126,
  CVX: 1965.422,
  EBAY: 439,
  GEV: 264.677,
  GLW: 861.401,
  ICE: 558.858,
  IONQ: 462.882,
  IREN: 424.357,
  LITE: 90.894,
  LRCX: 1249.171,
  MELI: 50.697,
  NET: 355.917,
  NFLX: 4106.33,
  NOK: 5724.642,
  NOW: 1038,
  NU: 4838.534,
  ORCL: 3139.45,
  PANW: 821,
  QCOM: 1070,
  QNT: 265.816,
  RKLB: 674.484,
  SHAZ: 38.478,
  SMCI: 661.468,
  SNOW: 356.2,
  SOFI: 1297.84,
  STX: 229.561,
  TER: 156.125,
  TSM: 5186.48,
  TWST: 68.179,
  U: 443.829,
  UMC: 2513.21,
  USAR: 375.32,
  VST: 339.395,
  WDC: 374.323,
  WULF: 501.522,
  ZM: 289.587,
};
