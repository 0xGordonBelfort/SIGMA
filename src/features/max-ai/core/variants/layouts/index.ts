// Registry of the full-card layouts, keyed by variant id.
import type { ComponentType } from "react";
import type { CardLayoutProps } from "../layoutTypes";
import type { VariantId } from "../useVariant";
import { BriefLayout } from "./BriefLayout";
import { StoryLayout } from "./StoryLayout";
import { TabsLayout } from "./TabsLayout";
import { TerminalLayout } from "./TerminalLayout";
import { TwinDialsLayout } from "./TwinDialsLayout";

export const FULL_LAYOUTS: Partial<Record<VariantId, ComponentType<CardLayoutProps>>> = {
  6: TabsLayout,
  7: BriefLayout,
  8: TwinDialsLayout,
  9: StoryLayout,
  10: TerminalLayout,
};
