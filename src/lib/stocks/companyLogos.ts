// Where each company's logo comes from, by the tickers of companies.ts. Read by
// api/stocks/logo, which a page asks for the picture, and by the perps' own
// table (features/perps/perpLogos.ts).
//
// Founder, 2026-12-25: "Make sure all the stocks and equities have graphics as
// well." Neither the stock registries nor the price feeds have a picture for
// most of these. Each is a square one with a ground of its own, so it fills its
// tile: the company's token at CoinGecko, or the icon of a venue that lists the
// stock.

const COINGECKO = (path: string) => `https://coin-images.coingecko.com/coins/images/${path}`;
const VENUE = (ticker: string) => `https://app.hyperliquid.xyz/coins/xyz:${ticker}.svg`;
const JUPITER = (file: string) => `https://static.datapi.jup.ag/token-icons/${file}`;

export const COMPANY_LOGOS: Readonly<Record<string, string>> = {
  AAPL: VENUE("AAPL"),
  AMC: COINGECKO("102179160/large/AMCc-icon-200.png?1791299642"),
  AMZN: COINGECKO("102178280/large/amzn-200.png?1789233782"),
  AVGO: COINGECKO("102179166/large/AVGOc-icon-200.png?1791299678"),
  BA: COINGECKO("102180489/large/BAc-official.png?1796116505"),
  BABA: JUPITER("4c636159b2656380143d0d077bef66673cb03ec78b2788011e417db3816f9718.webp"),
  BB: VENUE("BB"),
  BOT: JUPITER("a8a8fd1ab778af38c7afaf64674d0110b8f9f5aafffa882493d5785bbbc30487.webp"),
  "BRK.B": COINGECKO("102179245/large/BRK.Bc-icon-200.png?1791375041"),
  BULL: "https://backpack.exchange/api/stock-logo/BULL",
  COIN: VENUE("COIN"),
  COST: VENUE("COST"),
  CRCL: COINGECKO("102179169/large/CRCLc-icon-200.png?1791300332"),
  DELL: COINGECKO("102180126/large/DELLc-icon-200.png?1793941386"),
  DFDV: "https://xstocks-metadata.backed.fi/logos/tokens/DFDVx.png",
  DJT: COINGECKO("102179271/large/DJTc-icon-200.png?1791375840"),
  DKNG: VENUE("DKNG"),
  DNUT: COINGECKO("102179764/large/DNUTc-icon-200.png?1792862251"),
  DRAM: JUPITER("b063383074e52aa06ed5c91dd4bf64ba9b18dd7749d17f9a3de5e6ec6a23ae2e.webp"),
  GME: COINGECKO("102179174/large/GMEc-icon-200.png?1791300346"),
  GOOGL: COINGECKO("102175598/large/goog_200x200.png?1787068802"),
  GPRO: COINGECKO("102179186/large/GPROc-icon-200.png?1791300882"),
  GRND: JUPITER("e343990630ddd1082e6bfb3eb7c77e5914106a0118f160d06b2cf59f81d1af7b.webp"),
  HIMS: VENUE("HIMS"),
  HOOD: VENUE("HOOD"),
  HTZ: COINGECKO("102179175/large/b396ed85244f93f0b85fb135c2e5090638f65393b49854637e168d77d2180020.png?1791300349"),
  IBM: VENUE("IBM"),
  INTC: COINGECKO("102179182/large/cc2d84b704e34b83b5fc1f3b0e89c67e5ccc9142e666a50a5cbde261cf09e2aa.png?1791300868"),
  JNJ: COINGECKO("102180356/large/JNJc-official.png?1795167721"),
  KO: COINGECKO("102180360/large/KOc-official.png?1795168306"),
  LLY: VENUE("LLY"),
  LMT: JUPITER("e18f4e61a608e08d4b14db2da9f68749ca5c904b923847d2c48c452db8c66e69.webp"),
  LULU: COINGECKO("102180357/large/LULUc-official.png?1795167798"),
  MCD: COINGECKO("102180358/large/MCDc-official.png?1795167965"),
  META: COINGECKO("102175599/large/meta_200x200.png?1787068803"),
  MGM: JUPITER("aad3276c2f6540d551cf430be814fb36b6d7a946b682960cd595c74850f44173.webp"),
  MRNA: COINGECKO("102179188/large/MRNAc-icon-200.png?1791300887"),
  MRVL: COINGECKO("102179187/large/MRVLc-icon-200.png?1791300885"),
  MSFT: VENUE("MSFT"),
  MSTR: COINGECKO("102178282/large/mstr-200.png?1789233935"),
  MU: VENUE("MU"),
  NBIS: VENUE("NBIS"),
  NKE: JUPITER("fb43dae47099f22fcbca1877ab0ac820ef49a5760078adc25dfe5f79621044ce.webp"),
  NVDA: COINGECKO("102175596/large/nvda_200x200.png?1787068801"),
  PFE: COINGECKO("102179197/large/PFEc-icon-200.png?1791301545"),
  PLTR: COINGECKO("102178880/large/PLTR.png?1790582134"),
  QQQ: JUPITER("187b77f0c508707d3842db094b5190868180bdd555ed84805abb477c1c76c341.webp"),
  QUBT: COINGECKO("102179258/large/QUBTc-icon-200.png?1791375079"),
  RBLX: VENUE("RBLX"),
  RDDT: COINGECKO("102179256/large/RDDTc-icon-200.png?1791375073"),
  RIVN: VENUE("RIVN"),
  SHOP: "https://backpack.exchange/api/stock-logo/SHOP",
  SKHY: VENUE("SKHY"),
  SNAP: COINGECKO("102180001/large/SNAPc-icon-200.png?1793690336"),
  SNDK: COINGECKO("102178283/large/sndk-200.png?1789234014"),
  SPCX: COINGECKO("102178284/large/spcx-200.png?1789234077"),
  SPHR: JUPITER("a3eb082579b7561980ff4b5ab078732a6bbddd927fa4f205d541f56f4aa7e704.webp"),
  SPY: JUPITER("4d04cfdd8396f0c9274d49f135a458b7d4726cc098e3fc69bb3b4124eb24a2f2.webp"),
  STRC: VENUE("STRC"),
  TSLA: COINGECKO("102178285/large/tsla-200.png?1789234081"),
  TTWO: VENUE("TTWO"),
  UPS: JUPITER("08b610415d7c33764669e1a95c188bc4e08126f2402e96e0e09fec57f64dd795.webp"),
  VIDA: "https://xstocks-metadata.backed.fi/logos/tokens/VIDAx.png",
  WEN: COINGECKO("102179249/large/WENc-icon-200.png?1791375052"),
};
