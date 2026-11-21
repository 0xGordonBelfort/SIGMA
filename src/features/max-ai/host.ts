// The ONLY seam between Max AI and the Sigma codebase. Everything the module
// borrows from Sigma is re-exported here, so lifting Max AI into its own repo
// (maxai.xyz, the browser extension) means replacing this one file.
export { cn, formatRelative } from "@/lib/utils";
export { formatCompactUsd, formatPct } from "@/lib/portfolio/format";
