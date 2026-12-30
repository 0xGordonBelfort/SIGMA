"use client";

// The token page's Thesis tab: what people have said about this token, newest
// first, each with what they hold in it.
//
// THE CARD IS THE FOUNDER'S OWN and nothing about it is redrawn here
// (2026-12-24, sending two cards off his design board: "These are the only
// design that you can keep 100%"). It is the feed's, piece for piece
// (components/thesis/ThesisBubble), made smaller by one factor so it fits a
// phone. Everything round it, the rows and the market a card opens, is the
// phone's own.
//
// THE ROW UNDER THE BUBBLE is there when it has something to say
// (lib/thesis/tokenTheses.ts): Entry and Target. The feed's third figure, Exit,
// is not here: "isn't the target the same as the exit, it seem redundant. Maybe
// remove the exit metric?" (2026-12-24, of this page). Somebody who has sold
// still shows it, as the bubble's own first figure.
// At its right end stands the thesis's side: "x10
// LONG" for a perp, "BULLISH" or "BEARISH" for a plain one. Once somebody has
// seeded a market on it the crowd has a say, so a plain thesis shows that
// instead, as his message of the same day has it: "Instead of bearish or
// bullish. It should be yes or no. And then we would display odds on whatever
// one is in the lead". (The percentage wheel that stood there went on
// 2026-12-30: it "doesn't need the wheel".) A perp keeps its side beside the
// odds: he asked for the multiplier there.
//
// THE MONEY SIGN is dark until there is a market and green from then on
// (MarketSign). Dark, it opens the way to seed one. Green, the whole row opens
// the market.
//
// NOBODY'S MARGIN is on a card here, nor where a trade would be liquidated:
// "What I don't want is for others to see ppls margin metrics" (founder,
// 2026-12-26). The reader's own open trade says where it would be liquidated, on
// its own card (features/perps/phone/PerpTradeCard), and its margin no more:
// "On perps thesis markets it shouldn't show ones margin" (2026-12-30).

import { useMemo } from "react";
import { Heart, MessageCircle, MoreHorizontal, Repeat2 } from "lucide-react";
import { openTag } from "@/components/profile/phone/openPerson";
import { FitWidth, ThesisAssetBubble, ThesisMetricsCard } from "@/components/thesis/ThesisBubble";
import { Avatar } from "@/components/ui/Avatar";
import { thesisFigures, type TokenThesis } from "@/lib/thesis/tokenTheses";
import { cn } from "@/lib/utils";
import { MarketSign, SIGN_GLOW } from "./MarketSign";
import { Gems } from "./Gems";
import { OddsTag, oddsSpoken } from "./OddsTag";
import { age, countShort, marketOdds, metricText, orderTheses, textParts, type ThesisOrder } from "./tabMath";
import { EmptyList, ReadAgain, WaitingRows } from "./TabParts";
import x from "./tokenTabs.module.css";
import type { TokenTheses } from "./useTokenTheses";

/** The width the card is drawn at before it is made smaller: the feed's row,
 *  less the empty middle of the bubble. Its pieces keep the sizes they have to
 *  one another. */
export const PHONE_CARD_BASE = 488;

export interface ThesisActions {
  /** `from` is the heart itself: a diamond flies from it. */
  onHeart: (t: TokenThesis, from: Element) => void;
  onRepost: (t: TokenThesis) => void;
  /** Its replies, on the post. */
  onReply: (t: TokenThesis) => void;
  onShare: (t: TokenThesis) => void;
  onMore: (t: TokenThesis) => void;
  /** The market on it was tapped. */
  onMarket: (t: TokenThesis) => void;
  /** The dark sign was tapped: nobody has seeded one yet. */
  onSeed: (t: TokenThesis) => void;
}

/** What can be tapped on the card itself. */
export interface CardActions extends Pick<ThesisActions, "onMarket" | "onSeed"> {
  /** The token's bubble, where the card stands away from the token's chart: in
   *  the timeline. On the token's own page there is nothing for it to open. */
  onToken?: (t: TokenThesis) => void;
}

/** A thesis's words. A link in them is drawn as one: a post on X by whose it
 *  is, anything else by its site. A "$TICKER" opens its chart. */
export function Words({ text }: { text: string }) {
  return (
    <p className={x.postText}>
      {textParts(text).map((part, i) =>
        part.kind === "text" ? (
          <span key={i}>{part.text}</span>
        ) : part.kind === "tag" ? (
          <button key={i} type="button" className={x.tag} data-tag="" onClick={() => openTag(part.ticker)}>
            ${part.ticker}
          </button>
        ) : (
          <a key={i} className={x.postLink} href={part.href} target="_blank" rel="noopener noreferrer nofollow">
            {part.kind === "post" ? `@${part.handle}'s post` : part.text} ↗
          </a>
        )
      )}
    </p>
  );
}

/** The founder's card. The phone's timeline draws the same one under every
 *  thesis and every token somebody posts (post/phone/PhonePost.tsx). */
export function ThesisCard({
  t,
  priceUsd,
  capUsd,
  on,
  always = false,
  shared = false,
  canSeed = true,
}: {
  t: TokenThesis;
  priceUsd: number | null;
  capUsd: number | null;
  on: CardActions;
  /** The Entry and Target row whatever it has to say. The timeline's cards all
   *  have it ("With entry and. Target. That's how thesis and timeline bubbles
   *  look now", 2026-12-25). */
  always?: boolean;
  /** A token somebody posted with no thesis of theirs on it: it takes no side,
   *  and there is nothing to seed a market on. */
  shared?: boolean;
  /** False while the market that is open on it is still being read: no dark sign
   *  stands there until then. */
  canSeed?: boolean;
}) {
  const f = thesisFigures(t, priceUsd, capUsd);
  const odds = t.market ? marketOdds(t.market) : null;
  const perp = t.assetClass === "PERP";
  const metrics = (
    <ThesisMetricsCard
      entryUsd={f.entry}
      targetUsd={f.target}
      assetClass={t.assetClass}
      stance={shared || (odds && !perp) ? null : t.stance}
      leverage={t.leverage}
      say={(n) => metricText(n, f.unit)}
      targetLabel={f.targetLabel}
      odds={odds ? <OddsTag odds={odds} /> : null}
      narrow
    />
  );
  const { onToken } = on;
  const bubble = (
    <ThesisAssetBubble
      name={t.name}
      // A perp by its coin alone, as the reader's own trade has it ("Bitcoin",
      // "BTC"): the side under it says what it is.
      ticker={t.assetClass === "MEME" ? `$${t.ticker.replace(/^\$/, "")}` : t.assetClass === "PERP" ? t.ticker.replace(/-PERP$/i, "") : t.ticker}
      imageUrl={t.imageUrl}
      chain={t.chain}
      assetClass={t.assetClass}
      positionUsd={f.firstUsd}
      profitUsd={f.profitUsd}
      positionLabel={f.label}
      volumeUsd={t.market?.volumeUsd ?? null}
      narrow
    />
  );
  return (
    <div className={x.postCard}>
      <FitWidth base={PHONE_CARD_BASE} bleed={SIGN_GLOW}>
        <div className={x.pair}>
          {onToken ? (
            <button type="button" className={x.toChart} aria-label={`Open ${t.ticker || t.name}`} onClick={() => onToken(t)}>
              {bubble}
            </button>
          ) : (
            bubble
          )}
          {f.row || always ? (
            t.market ? (
              <button
                type="button"
                className={x.under}
                aria-haspopup="dialog"
                aria-label={`Open the market: ${t.market.question}${odds ? ` ${oddsSpoken(odds)}` : ""}`}
                onClick={() => on.onMarket(t)}
              >
                {metrics}
                <MarketSign live />
              </button>
            ) : (
              <div className={x.under}>
                {metrics}
                {t.marketMint && !shared && canSeed ? <MarketSign label="Seed a market on this thesis" onOpen={() => on.onSeed(t)} /> : null}
              </div>
            )
          ) : null}
        </div>
      </FitWidth>
    </div>
  );
}

function Post({ t, now, priceUsd, capUsd, on }: { t: TokenThesis; now: number; priceUsd: number | null; capUsd: number | null; on: ThesisActions }) {
  const { handle, name, avatarUrl } = t.author;
  const sample = t.id.startsWith("demo-");
  // A call made without a post has hearts and nothing else: its other two are
  // marks. A sample's replies are nowhere to be opened.
  const post = t.postId !== null;
  const again = (
    <>
      <Repeat2 size={17} strokeWidth={2} aria-hidden="true" />
      {t.reposts ? <span className="tabular-nums">{countShort(t.reposts)}</span> : null}
    </>
  );
  const replies = (
    <>
      <MessageCircle size={16} strokeWidth={2} aria-hidden="true" />
      {t.comments ? <span className="tabular-nums">{countShort(t.comments)}</span> : null}
    </>
  );
  return (
    <article className={x.post}>
      <span className={x.postPic} style={t.repostedBy ? { marginTop: 22 } : undefined}>
        <Avatar src={avatarUrl} alt={name ?? handle} size={28} profileHandle={sample ? undefined : handle} />
      </span>
      <div className={x.postBody}>
        {t.repostedBy ? (
          <p className={x.again2}>
            <Repeat2 size={13} strokeWidth={2.2} aria-hidden="true" />@{t.repostedBy.handle} reposted
          </p>
        ) : null}
        <p className={x.postHead}>
          <span className={x.postName}>{name || `@${handle}`}</span>
          <span className={x.postWhen}>
            {name ? `@${handle} · ` : "· "}
            {age(t.at, now)}
          </span>
        </p>
        {t.text ? <Words text={t.text} /> : null}
        <ThesisCard t={t} priceUsd={priceUsd} capUsd={capUsd} on={on} />
        <div className={x.acts}>
          <button
            type="button"
            className={cn(x.act, t.liked && x.actLit)}
            aria-label={`Like, ${t.hearts}`}
            aria-pressed={t.liked}
            onClick={(e) => on.onHeart(t, e.currentTarget)}
          >
            <Heart size={16} strokeWidth={2} fill={t.liked ? "currentColor" : "none"} aria-hidden="true" />
            {t.hearts > 0 ? <span className="tabular-nums">{countShort(t.hearts)}</span> : null}
          </button>
          {post ? (
            <button type="button" className={x.act} aria-label={`Reply, ${t.comments ?? 0}`} onClick={() => on.onReply(t)}>
              {replies}
            </button>
          ) : (
            <span className={x.act} aria-hidden="true">
              {replies}
            </span>
          )}
          {post || sample ? (
            <button
              type="button"
              className={cn(x.act, t.reposted && x.actAgain)}
              style={{ width: "21%" }}
              aria-label={`Repost, ${t.reposts ?? 0}`}
              aria-pressed={t.reposted}
              onClick={() => on.onRepost(t)}
            >
              {again}
            </button>
          ) : (
            <span className={x.act} style={{ width: "21%" }} aria-hidden="true">
              {again}
            </span>
          )}
          <Gems count={t.diamonds} />
          <button type="button" className={x.dots} aria-haspopup="dialog" aria-label="More" onClick={() => on.onMore(t)}>
            <MoreHorizontal size={17} strokeWidth={2.2} aria-hidden="true" />
          </button>
        </div>
      </div>
    </article>
  );
}

export function ThesisList({
  theses,
  now,
  priceUsd,
  capUsd,
  on,
}: {
  theses: readonly TokenThesis[];
  now: number;
  priceUsd: number | null;
  capUsd: number | null;
  on: ThesisActions;
}) {
  return (
    <div className={x.posts}>
      {theses.map((t) => (
        <Post key={t.id} t={t} now={now} priceUsd={priceUsd} capUsd={capUsd} on={on} />
      ))}
    </div>
  );
}

/** The tab: the list in the order asked for, or why there is none. */
export function ThesisTab({
  theses,
  order,
  now,
  priceUsd,
  capUsd,
  on,
}: {
  theses: TokenTheses;
  order: ThesisOrder;
  now: number;
  priceUsd: number | null;
  capUsd: number | null;
  on: ThesisActions;
}) {
  const rows = useMemo(() => orderTheses(theses.theses, order), [theses.theses, order]);
  if (theses.failed) return <ReadAgain onAgain={theses.reload} />;
  if (theses.loading) return <WaitingRows rows={4} />;
  if (rows.length === 0) {
    return <EmptyList words={theses.theses.length > 0 ? "No one you follow has posted a thesis" : "No thesis on this token yet"} />;
  }
  return <ThesisList theses={rows} now={now} priceUsd={priceUsd} capUsd={capUsd} on={on} />;
}
