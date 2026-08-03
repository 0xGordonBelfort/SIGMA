// sanitizeSvg — zero-dependency, allowlist-first sanitizer for untrusted SVG.
//
// WHY THIS EXISTS
// ---------------
// An uploaded overlay ends up at a PUBLIC S3 URL served with its stored
// Content-Type. Rendering an SVG through <img> is a "secure static mode": no
// script, no external fetches, no interaction. But nothing stops an attacker
// from sending the raw bucket URL to a victim, and a top-level navigation to
// `image/svg+xml` renders the file as a full SVG *document* — same-origin with
// the bucket host, with script execution, network access and links enabled.
// So the file must be safe as a document, not merely safe as an <img>.
//
// DESIGN
// ------
//  1. Allowlist of ELEMENTS (denylists lose to the element you did not think
//     of). Anything not on the list has its whole subtree dropped, which is
//     also what browsers do with unknown SVG elements — so we are not changing
//     the rendered result, only removing what the renderer already ignores.
//  2. Denylist + URL policy for ATTRIBUTES (there are hundreds of legitimate
//     SVG presentation attributes; an allowlist there would silently break
//     real artwork). Every attribute that can carry a URL is scheme-checked.
//  3. XML WELL-FORMEDNESS IS ENFORCED. Every "sanitizer bypass" in the wild is
//     a parser differential: our parser sees one tree, the browser sees
//     another. If we cannot parse it exactly, we refuse it instead of guessing.
//  4. FAIL CLOSED. Anything ambiguous (compressed, non-UTF-8, DOCTYPE with an
//     internal subset, an undefined entity, an unclosed tag) is a rejection,
//     never a best-effort store.
//  5. IDEMPOTENCE CHECK. The output is re-sanitized; if the second pass wants
//     to change anything, the first pass produced markup it does not itself
//     consider clean, and we reject rather than ship it.
//
// Everything below operates on the DECODED TEXT of the upload.

/** Hard ceiling on the markup we will even attempt to parse. */
export const SVG_MAX_BYTES = 1024 * 1024; // 1 MB — see route for the rationale.

export type SanitizeResult =
  | { ok: true; svg: string; removed: string[] }
  | { ok: false; reason: string };

/** Thrown internally for every fail-closed path; converted to `{ ok:false }`. */
class Rejected extends Error {}

function reject(msg: string): never {
  throw new Rejected(msg);
}

// ---------------------------------------------------------------------------
// Element allowlist (lowercased local names)
// ---------------------------------------------------------------------------
// Structural + shapes + text + paint servers + filters + SMIL. This is the
// full set of SVG 1.1 elements that can produce pixels, minus every element
// that can execute code or load a foreign document.
//
// DELIBERATELY ABSENT, and why:
//   script        — executes JS on direct navigation.
//   foreignObject — embeds arbitrary HTML (iframes, forms, <script> via HTML
//                   parsing rules) inside the SVG.
//   iframe/embed/object/frame/frameset — nested browsing contexts.
//   handler       — SVG 1.2 Tiny event handler element (an <script> by another
//                   name; Opera-era, but cheap to exclude).
//   audio/video/animation — SVG 1.2 media elements that fetch remote URLs.
//   meta/link/base — HTML head elements; <base>/<link rel=stylesheet> would
//                   re-root relative URLs / pull remote CSS if the document is
//                   ever parsed in HTML mode.
const ALLOWED_ELEMENTS = new Set<string>([
  // structure
  "svg", "g", "defs", "symbol", "use", "switch", "view",
  "title", "desc", "metadata", "style",
  // shapes
  "path", "rect", "circle", "ellipse", "line", "polyline", "polygon",
  // text
  "text", "tspan", "textpath", "tref", "altglyph", "altglyphdef",
  "altglyphitem", "glyphref",
  // raster
  "image",
  // paint servers
  "lineargradient", "radialgradient", "stop", "pattern", "solidcolor",
  // clipping / masking / markers
  "clippath", "mask", "marker",
  // filters
  "filter", "feblend", "fecolormatrix", "fecomponenttransfer", "fecomposite",
  "feconvolvematrix", "fediffuselighting", "fedisplacementmap", "fedistantlight",
  "fedropshadow", "feflood", "fefunca", "fefuncb", "fefuncg", "fefuncr",
  "fegaussianblur", "feimage", "femerge", "femergenode", "femorphology",
  "feoffset", "fepointlight", "fespecularlighting", "fespotlight", "fetile",
  "feturbulence",
  // SMIL animation (kept: legitimate animated overlays are a real use case;
  // every animation element is additionally screened by screenAnimation())
  "animate", "animatetransform", "animatemotion", "animatecolor", "mpath", "set",
  // links
  "a",
]);

/** Named for better rejection/report messages; all are absent from the allowlist. */
const NOTORIOUS = new Set<string>([
  "script", "foreignobject", "iframe", "embed", "object", "handler",
  "audio", "video", "animation", "link", "base", "meta", "frame", "frameset",
]);

/** Elements whose href is a *resource fetch* the renderer performs for us. */
const MEDIA_HREF_ELEMENTS = new Set(["image", "feimage"]);

/** SMIL elements — these can retarget any attribute at animation time. */
const ANIMATION_ELEMENTS = new Set([
  "animate", "animatetransform", "animatemotion", "animatecolor", "set",
]);

/**
 * Attribute names an animation element must never be pointed at.
 * `<set attributeName="href" to="javascript:alert(1)"/>` inside an <a> is the
 * canonical SMIL bypass: the markup contains no javascript: URL on any element
 * until the animation fires and writes one.
 */
const ANIMATABLE_DENY = new Set(["href", "xlink:href", "src", "style", "class", "from", "to"]);

/**
 * Attributes dropped unconditionally, regardless of value.
 *  on*        — every event handler (onload on the root <svg> is the single
 *               most common weaponised SVG).
 *  xml:base   — re-roots every relative URL in the document at an attacker
 *               origin, turning otherwise-safe relative refs into remote ones.
 *  src/data/codebase/srcdoc/ping/formaction/action/background — HTML-flavoured
 *               loaders that would come alive if the file were ever parsed as
 *               HTML (a sniffing bug, a proxy that rewrites Content-Type, a
 *               future thumbnailer). Cheap to remove, no SVG use.
 */
function isDeniedAttrName(local: string, raw: string): string | null {
  const r = raw.toLowerCase();
  if (/^on/.test(local) || /^on/.test(r)) return "event handler attribute";
  if (r === "xml:base") return "xml:base";
  if (["src", "data", "codebase", "srcdoc", "ping", "formaction", "action", "background"].includes(local)) {
    return `HTML loader attribute ${local}`;
  }
  return null;
}

/** Namespaces we permit on xmlns / xmlns:* declarations. */
const ALLOWED_NAMESPACES = new Set([
  "http://www.w3.org/2000/svg",
  "http://www.w3.org/1999/xlink",
  "http://www.w3.org/XML/1998/namespace",
  // Inkscape/Illustrator/Sodipodi metadata namespaces are inert (they only
  // qualify editor bookkeeping attributes, which no renderer acts on).
  "http://www.inkscape.org/namespaces/inkscape",
  "http://sodipodi.sourceforge.net/DTD/sodipodi-0.0.dtd",
  "http://purl.org/dc/elements/1.1/",
  "http://creativecommons.org/ns#",
  "http://www.w3.org/1999/02/22-rdf-syntax-ns#",
  "http://ns.adobe.com/AdobeIllustrator/10.0/",
  "http://ns.adobe.com/AdobeSVGViewerExtensions/3.0/",
]);

// ---------------------------------------------------------------------------
// Entity / URL normalisation
// ---------------------------------------------------------------------------

const XML_PREDEFINED = new Set(["amp", "lt", "gt", "quot", "apos"]);

function codePoint(n: number): string {
  if (!Number.isFinite(n) || n < 0 || n > 0x10ffff) return "";
  try {
    return String.fromCodePoint(n);
  } catch {
    return "";
  }
}

/**
 * Decode entity references *for the purpose of a security check only* — the
 * emitted markup keeps its original encoding. Browsers decode before resolving
 * a URL scheme, so `java&#115;cript:alert(1)` and `&#106;avascript:…` are live
 * URLs; a check on the raw text would miss both. Looped (bounded) because a
 * double-encoded payload decodes in two steps.
 */
function decodeForCheck(input: string): string {
  let cur = input;
  for (let pass = 0; pass < 3; pass++) {
    const next = cur
      .replace(/&#[xX]([0-9a-fA-F]+);?/g, (_m, h) => codePoint(parseInt(h, 16)))
      .replace(/&#(\d+);?/g, (_m, d) => codePoint(parseInt(d, 10)))
      // HTML5 named refs are NOT valid in XML (we reject them elsewhere), but
      // decoding them here can only make the check stricter.
      .replace(/&colon;?/gi, ":")
      .replace(/&tab;?/gi, "\t")
      .replace(/&newline;?/gi, "\n")
      .replace(/&amp;?/gi, "&");
    if (next === cur) break;
    cur = next;
  }
  return cur;
}

/**
 * Canonical form used for every scheme decision: entities decoded, all C0/C1
 * control characters and whitespace removed, lowercased. Browsers strip
 * TAB/LF/CR (and leading control chars) *inside* a scheme, so `java\nscript:`
 * navigates — the URL parser must be at least as permissive as they are.
 */
function normalizeUrl(v: string): string {
  return decodeForCheck(v)
    // C0 controls + space, DEL + C1 controls, and the zero-width / BiDi
    // formatting characters a URL parser also discards.
    .replace(/[\u0000-\u0020\u007f-\u00a0\u200b-\u200f\u2028\u2029\u202a-\u202e\ufeff]/g, "")
    .toLowerCase();
}

/** Schemes that are never acceptable anywhere in the document. */
function hasDangerousScheme(normalized: string): boolean {
  return (
    normalized.startsWith("javascript:") ||
    normalized.startsWith("vbscript:") ||
    normalized.startsWith("livescript:") ||
    normalized.startsWith("mocha:") ||
    // data:text/html and data:image/svg+xml are *documents*: navigating to
    // them (or loading them where a document context exists) executes script.
    normalized.startsWith("data:text/html") ||
    normalized.startsWith("data:application/xhtml") ||
    normalized.startsWith("data:image/svg") ||
    // blob:/filesystem: reference the *viewer's* origin, not ours.
    normalized.startsWith("blob:") ||
    normalized.startsWith("filesystem:") ||
    // A javascript: URL can also hide mid-string in a CSS/attribute value.
    normalized.includes("javascript:") ||
    normalized.includes("vbscript:")
  );
}

type HrefPolicy = "fragment" | "media" | "link";

/**
 * Decide whether a URL may stay.
 *  fragment — same-document refs only (#id). Used by <use>, paint servers,
 *             filters, masks, textPath, mpath: an http(s) value here is an
 *             external reference the renderer *fetches*, which is both an
 *             SSRF-ish beacon (it phones home with the viewer's IP/referrer)
 *             and, for <use>, a document-inclusion primitive.
 *  media    — plus inline raster data: URIs, which are decoded by an image
 *             codec and cannot execute anything.
 *  link     — plus http/https/mailto: an <a> is a navigation, and stripping
 *             every link would break legitimate branded overlays.
 */
function isAllowedUrl(rawValue: string, policy: HrefPolicy): boolean {
  const n = normalizeUrl(rawValue);
  if (n === "") return true; // empty attribute is inert
  if (hasDangerousScheme(n)) return false;
  if (n.startsWith("#")) return true; // same-document fragment
  if (policy === "media") {
    return /^data:image\/(png|jpe?g|gif|webp|bmp);base64,/.test(n);
  }
  if (policy === "link") {
    return n.startsWith("https://") || n.startsWith("http://") || n.startsWith("mailto:");
  }
  return false; // fragment policy: everything else is external
}

/** url(...) tokens inside CSS or a presentation attribute. */
function sanitizeUrlTokens(value: string, onRemoved: (why: string) => void): string {
  return value.replace(/url\(\s*(['"]?)([^'")]*)\1\s*\)/gi, (whole, _q, target: string) => {
    const n = normalizeUrl(target);
    if (n.startsWith("#")) return whole; // local paint server / filter — keep
    if (/^data:image\/(png|jpe?g|gif|webp|bmp);base64,/.test(n)) return whole;
    onRemoved(`off-origin url() reference (${target.slice(0, 40)})`);
    // `none` is a valid value for every property that accepts url() (fill,
    // stroke, filter, mask, clip-path, marker-*, cursor), so the document
    // stays well-formed and simply paints nothing there.
    return "none";
  });
}

// ---------------------------------------------------------------------------
// CSS (both <style> text and style="" attributes)
// ---------------------------------------------------------------------------
/**
 * CSS is a second, independent code surface inside SVG. It can fetch remote
 * resources (@import, url()), and historically execute (IE expression(),
 * Firefox -moz-binding, IE behavior:).
 *
 * @import and off-origin url() are STRIPPED — they are usually a stray webfont
 * in an export and the artwork survives without them. The execution vectors
 * are a REJECT, not a strip: their presence means the file is not a design
 * asset, and silently repairing a weaponised file is the wrong signal.
 */
function sanitizeCss(css: string, onRemoved: (why: string) => void): string {
  let out = css;

  // @import can pull an entire remote stylesheet (and leaks the viewer's IP).
  out = out.replace(/@import[^;]*(;|$)/gi, () => {
    onRemoved("CSS @import");
    return "";
  });
  // @namespace can bind a prefix to the XHTML namespace, re-typing elements.
  out = out.replace(/@namespace[^;]*(;|$)/gi, () => {
    onRemoved("CSS @namespace");
    return "";
  });

  out = sanitizeUrlTokens(out, onRemoved);

  const probe = normalizeUrl(out);
  for (const bad of ["expression(", "-moz-binding", "behavior:", "javascript:", "vbscript:", "@import"]) {
    if (probe.includes(bad)) reject(`CSS contains a code-execution construct (${bad}).`);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Tokenizer
// ---------------------------------------------------------------------------

interface Attr {
  raw: string;   // name exactly as written
  local: string; // lowercased, namespace prefix stripped
  prefix: string;// lowercased prefix, "" if none
  value: string; // raw (still-encoded) value
}

interface Tag {
  raw: string;
  local: string;
  attrs: Attr[];
  selfClosing: boolean;
  end: number; // index just past '>'
}

const NAME_CHARS = /[A-Za-z0-9_.:\-\u00c0-\u02ff\u0370-\u1fff\u3001-\ud7ff\uf900-\ufdcf]/;

function localOf(name: string): { local: string; prefix: string } {
  const i = name.lastIndexOf(":");
  if (i < 0) return { local: name.toLowerCase(), prefix: "" };
  return { local: name.slice(i + 1).toLowerCase(), prefix: name.slice(0, i).toLowerCase() };
}

/** Parse a start tag beginning at `src[i] === '<'`. Rejects on anything odd. */
function parseTag(src: string, i: number): Tag {
  let p = i + 1;
  let name = "";
  while (p < src.length && NAME_CHARS.test(src[p])) name += src[p++];
  if (!name) reject("Malformed markup: '<' not followed by an element name.");

  const attrs: Attr[] = [];
  for (;;) {
    // skip whitespace
    while (p < src.length && /\s/.test(src[p])) p++;
    if (p >= src.length) reject("Malformed markup: unterminated tag.");

    if (src[p] === ">") {
      p++;
      break;
    }
    if (src[p] === "/") {
      if (src[p + 1] !== ">") reject("Malformed markup: stray '/' inside a tag.");
      p += 2;
      return { raw: name, ...localOf(name), attrs, selfClosing: true, end: p };
    }

    let aname = "";
    while (p < src.length && NAME_CHARS.test(src[p])) aname += src[p++];
    if (!aname) reject(`Malformed markup: unexpected character '${src[p]}' inside <${name}>.`);

    while (p < src.length && /\s/.test(src[p])) p++;
    // XML has no boolean attributes and no unquoted values. Refusing both is
    // how we stay bug-compatible with the browser's XML parser instead of
    // inventing a more permissive grammar it does not share.
    if (src[p] !== "=") reject(`Malformed markup: attribute "${aname}" has no value (XML requires name="value").`);
    p++;
    while (p < src.length && /\s/.test(src[p])) p++;
    const quote = src[p];
    if (quote !== '"' && quote !== "'") {
      reject(`Malformed markup: attribute "${aname}" value is not quoted.`);
    }
    p++;
    const close = src.indexOf(quote, p);
    if (close < 0) reject(`Malformed markup: unterminated value for "${aname}".`);
    const value = src.slice(p, close);
    // A raw '<' inside an attribute value is a fatal XML error; if we tolerated
    // it, our tag boundaries and the browser's would disagree.
    if (value.includes("<")) reject(`Malformed markup: '<' inside the "${aname}" attribute value.`);
    p = close + 1;

    attrs.push({ raw: aname, ...localOf(aname), value });
  }
  return { raw: name, ...localOf(name), attrs, selfClosing: false, end: p };
}

/** Reject any entity reference that is not one XML defines or a numeric one. */
function assertEntitiesDefined(text: string, where: string): void {
  const re = /&(#[xX]?[0-9a-fA-F]+|[A-Za-z][A-Za-z0-9._-]*)?;?/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const body = m[1];
    // A bare '&' is a fatal XML error — and an entity we never defined is how
    // billion-laughs / XXE payloads are *referenced*. Either way: no guessing.
    if (!body) reject(`Malformed markup: bare '&' in ${where}.`);
    if (body.startsWith("#")) continue;
    if (!XML_PREDEFINED.has(body.toLowerCase())) {
      reject(`Undefined XML entity "&${body};" in ${where} (entity definitions are not allowed).`);
    }
  }
}

function escapeAttrValue(v: string): string {
  // Values are re-emitted inside double quotes; only a literal '"' needs work.
  // '&' is left alone on purpose: assertEntitiesDefined() has already proven
  // every '&' starts a valid reference, so re-escaping would double-encode it.
  return v.replace(/"/g, "&quot;");
}

// ---------------------------------------------------------------------------
// Element / attribute screening
// ---------------------------------------------------------------------------

/** Whole-element verdict, evaluated at the start tag. */
function screenElement(tag: Tag): string | null {
  if (!ALLOWED_ELEMENTS.has(tag.local)) {
    return NOTORIOUS.has(tag.local)
      ? `<${tag.raw}> (disallowed element)`
      : `<${tag.raw}> (not an allowed SVG element)`;
  }
  if (ANIMATION_ELEMENTS.has(tag.local)) {
    for (const a of tag.attrs) {
      if (a.local === "attributename") {
        const target = normalizeUrl(a.value);
        if (ANIMATABLE_DENY.has(target)) {
          // e.g. <set attributeName="href" to="javascript:…"> — the payload
          // only exists once the animation runs, so no attribute-level check
          // would ever see it.
          return `<${tag.raw} attributeName="${target}"> (animating a URL/style attribute)`;
        }
      }
      // from/to/by/values carry the animated value itself.
      if (["from", "to", "by", "values"].includes(a.local)) {
        if (hasDangerousScheme(normalizeUrl(a.value))) {
          return `<${tag.raw} ${a.local}="…"> (animates to a dangerous URL)`;
        }
      }
    }
  }
  return null;
}

function hrefPolicyFor(elementLocal: string): HrefPolicy {
  if (elementLocal === "a") return "link";
  if (MEDIA_HREF_ELEMENTS.has(elementLocal)) return "media";
  return "fragment";
}

/** Returns the attribute to emit, or null to drop it. */
function screenAttr(tag: Tag, a: Attr, onRemoved: (why: string) => void): Attr | null {
  const denied = isDeniedAttrName(a.local, a.raw);
  if (denied) {
    onRemoved(`${denied} ${a.raw}= on <${tag.raw}>`);
    return null;
  }

  // Namespace declarations: an element is allowlisted by LOCAL name, so a
  // rogue xmlns could otherwise re-type an allowed name into a foreign
  // (e.g. XHTML) namespace.
  if (a.raw.toLowerCase() === "xmlns" || a.prefix === "xmlns") {
    if (!ALLOWED_NAMESPACES.has(a.value.trim())) {
      onRemoved(`namespace declaration ${a.raw}="${a.value.slice(0, 40)}"`);
      return null;
    }
    return a;
  }

  // Style attribute → CSS surface.
  if (a.local === "style") {
    const cleaned = sanitizeCss(a.value, onRemoved);
    return { ...a, value: cleaned };
  }

  // URL-bearing attributes.
  if (a.local === "href" || (a.prefix === "xlink" && a.local === "href")) {
    if (!isAllowedUrl(a.value, hrefPolicyFor(tag.local))) {
      onRemoved(`${a.raw}="${a.value.slice(0, 60)}" on <${tag.raw}>`);
      return null;
    }
    return a;
  }

  // Every remaining value may still hide a url() (fill, stroke, filter, mask,
  // clip-path, marker-*, cursor, and any presentation attribute) or a scheme.
  if (/url\s*\(/i.test(a.value)) {
    return { ...a, value: sanitizeUrlTokens(a.value, onRemoved) };
  }
  if (hasDangerousScheme(normalizeUrl(a.value))) {
    onRemoved(`${a.raw}="${a.value.slice(0, 60)}" (dangerous scheme)`);
    return null;
  }
  return a;
}

// ---------------------------------------------------------------------------
// Main pass
// ---------------------------------------------------------------------------

function sanitizeOnce(source: string): { svg: string; removed: string[] } {
  const removed: string[] = [];
  const note = (why: string) => {
    if (removed.length < 200 && !removed.includes(why)) removed.push(why);
  };

  const out: string[] = [];
  const stack: string[] = []; // open element local names
  let dropDepth = -1;         // stack depth of the dropped subtree, -1 = not dropping
  const dropping = () => dropDepth >= 0;
  let rootSeen = false;
  let i = 0;

  const src = source;
  while (i < src.length) {
    const lt = src.indexOf("<", i);

    // --- text node --------------------------------------------------------
    if (lt < 0 || lt > i) {
      const text = src.slice(i, lt < 0 ? src.length : lt);
      assertEntitiesDefined(text, "text content");
      if (!dropping()) {
        out.push(stack[stack.length - 1] === "style" ? sanitizeCss(text, note) : text);
      }
      if (lt < 0) break;
      i = lt;
      continue;
    }

    // --- comment ----------------------------------------------------------
    if (src.startsWith("<!--", i)) {
      const end = src.indexOf("-->", i + 4);
      if (end < 0) reject("Malformed markup: unterminated comment.");
      // Dropped wholesale: comments carry no pixels, and a half-parsed comment
      // is a classic way to make two parsers disagree about where markup ends.
      i = end + 3;
      continue;
    }

    // --- CDATA ------------------------------------------------------------
    if (src.startsWith("<![CDATA[", i)) {
      const end = src.indexOf("]]>", i + 9);
      if (end < 0) reject("Malformed markup: unterminated CDATA section.");
      const inner = src.slice(i + 9, end);
      if (!dropping()) {
        if (stack[stack.length - 1] === "style") {
          // Illustrator wraps CSS in CDATA; that content IS parsed as CSS.
          out.push(`<![CDATA[${sanitizeCss(inner, note)}]]>`);
        } else {
          // Elsewhere CDATA is character DATA: the browser renders it as text,
          // never as markup. Keeping the wrapper is what makes that true — if
          // we unwrapped it, `<![CDATA[<script>…]]>` would become live markup.
          out.push(`<![CDATA[${inner}]]>`);
        }
      }
      i = end + 3;
      continue;
    }

    // --- DOCTYPE / other declarations -------------------------------------
    if (src.startsWith("<!", i)) {
      const gt = src.indexOf(">", i);
      if (gt < 0) reject("Malformed markup: unterminated declaration.");
      const decl = src.slice(i, gt + 1);
      if (/\[/.test(decl)) {
        // An internal subset defines ENTITIES: billion-laughs (memory DoS) and
        // XXE (SYSTEM "file:///etc/passwd") both live here. There is no safe
        // subset worth supporting for an overlay image.
        reject("DOCTYPE internal subset (entity definitions) is not allowed.");
      }
      note("DOCTYPE declaration");
      i = gt + 1;
      continue;
    }

    // --- processing instruction -------------------------------------------
    if (src.startsWith("<?", i)) {
      const end = src.indexOf("?>", i + 2);
      if (end < 0) reject("Malformed markup: unterminated processing instruction.");
      // Includes the XML declaration. We drop them all and emit our own
      // declaration: `<?xml-stylesheet href="http://…"?>` pulls a REMOTE
      // stylesheet, and an `encoding=` that disagrees with the bytes we
      // sanitized would make the browser re-decode into different markup.
      i = end + 2;
      continue;
    }

    // --- end tag ----------------------------------------------------------
    if (src.startsWith("</", i)) {
      let p = i + 2;
      let name = "";
      while (p < src.length && NAME_CHARS.test(src[p])) name += src[p++];
      while (p < src.length && /\s/.test(src[p])) p++;
      if (src[p] !== ">") reject("Malformed markup: unterminated end tag.");
      p++;
      const { local } = localOf(name);
      const top = stack.pop();
      if (top !== local) {
        reject(`Malformed markup: </${name}> does not close <${top ?? "(nothing)"}>.`);
      }
      if (dropping()) {
        if (stack.length === dropDepth) dropDepth = -1; // subtree finished
      } else {
        out.push(`</${name}>`);
      }
      i = p;
      continue;
    }

    // --- start tag --------------------------------------------------------
    const tag = parseTag(src, i);
    i = tag.end;

    if (!rootSeen) {
      rootSeen = true;
      if (tag.local !== "svg") reject(`Root element must be <svg>, found <${tag.raw}>.`);
      const xmlns = tag.attrs.find((a) => a.raw.toLowerCase() === "xmlns");
      if (xmlns && xmlns.value.trim() !== "http://www.w3.org/2000/svg") {
        reject(`Root xmlns must be the SVG namespace, found "${xmlns.value.slice(0, 60)}".`);
      }
      if (!xmlns) tag.attrs.unshift({ raw: "xmlns", local: "xmlns", prefix: "", value: "http://www.w3.org/2000/svg" });
    }

    if (dropping()) {
      // Inside a removed subtree: track depth only, emit nothing.
      if (!tag.selfClosing) stack.push(tag.local);
      continue;
    }

    for (const a of tag.attrs) assertEntitiesDefined(a.value, `the ${a.raw} attribute`);

    const verdict = screenElement(tag);
    if (verdict) {
      note(verdict);
      // Drop the element AND its children. Browsers do not render the
      // descendants of an unknown SVG element either, so for allowlist misses
      // this matches the renderer; for <script>/<foreignObject> the children
      // ARE the payload.
      if (!tag.selfClosing) {
        dropDepth = stack.length;
        stack.push(tag.local);
      }
      continue;
    }

    const keptAttrs: string[] = [];
    for (const a of tag.attrs) {
      const kept = screenAttr(tag, a, note);
      if (kept) keptAttrs.push(`${kept.raw}="${escapeAttrValue(kept.value)}"`);
    }
    out.push(`<${tag.raw}${keptAttrs.length ? " " + keptAttrs.join(" ") : ""}${tag.selfClosing ? "/>" : ">"}`);
    if (!tag.selfClosing) stack.push(tag.local);
  }

  if (stack.length) reject(`Malformed markup: <${stack[stack.length - 1]}> is never closed.`);
  if (!rootSeen) reject("No <svg> element found.");
  if (dropping()) reject("Malformed markup: a removed element was never closed.");

  return { svg: `<?xml version="1.0" encoding="UTF-8"?>\n${out.join("").trim()}\n`, removed };
}

// ---------------------------------------------------------------------------
// Public entry point
// ---------------------------------------------------------------------------

/**
 * Sanitize untrusted SVG markup. Never throws — every failure is
 * `{ ok: false, reason }` and the caller must NOT store the file.
 */
export function sanitizeSvg(input: string): SanitizeResult {
  try {
    if (input.length > SVG_MAX_BYTES) {
      return { ok: false, reason: "SVG markup is too large to sanitize." };
    }
    // A NUL byte means the text is not what we think it is (UTF-16 mis-decode,
    // or a deliberate truncation trick against a downstream C parser).
    if (input.includes("\u0000")) {
      return { ok: false, reason: "SVG contains NUL bytes; expected plain UTF-8 markup." };
    }

    const first = sanitizeOnce(input.replace(/^\ufeff/, ""));

    // Idempotence: re-sanitizing clean output must be a no-op. If pass two
    // still finds something to remove, pass one emitted markup it does not
    // itself consider safe — that is exactly the shape of a sanitizer bypass,
    // so we refuse instead of shipping it.
    const second = sanitizeOnce(first.svg.replace(/^<\?xml[^>]*\?>\s*/, ""));
    if (second.removed.length > 0 || second.svg.trim() !== first.svg.trim()) {
      return {
        ok: false,
        reason: "SVG could not be sanitized to a stable, verifiably clean result.",
      };
    }

    // Belt and braces. These literals cannot survive a correct pass, so a hit
    // means the tokenizer was fooled. Note this also rejects the strings in
    // inert TEXT content (a <desc> mentioning "javascript:"), which we accept
    // as a deliberate false-positive for an image upload.
    const probe = first.svg.toLowerCase();
    for (const lit of ["<script", "<foreignobject", "<iframe", "<embed", "javascript:", "vbscript:", "@import"]) {
      if (probe.includes(lit)) {
        return { ok: false, reason: `SVG still contains "${lit}" after sanitizing; refusing to store it.` };
      }
    }
    if (/\son[a-z]+\s*=\s*["']/i.test(first.svg)) {
      return { ok: false, reason: "SVG still contains an event-handler attribute after sanitizing." };
    }

    return { ok: true, svg: first.svg, removed: first.removed };
  } catch (e) {
    if (e instanceof Rejected) return { ok: false, reason: e.message };
    return { ok: false, reason: `SVG could not be parsed: ${(e as Error)?.message ?? "unknown error"}` };
  }
}
