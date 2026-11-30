// The chart corner row's ROOM KEY: a value ChartStage changes whenever its own
// chrome after the caller's extra changes width without the stage resizing
// (today: the liquidation-label pin appearing or going). The caller's chips
// that step down on overflow (Perps: the P&L label, the position chips) start
// again from "everything" when it changes, exactly as they do on a resize, so
// room the pin gives back is taken up again and room it takes is given up.
import { createContext, useContext } from "react";

export const ChartRowRoomContext = createContext<string>("");

export function useChartRowRoom(): string {
  return useContext(ChartRowRoomContext);
}

// The corner row's FIT: the one factor ChartStage draws the corner row and the
// analysis controls at when the chart is too narrow for them side by side
// (1 = as designed). Their menus are drawn at it too. A menu that places
// itself in the stage from drawn sizes (LiquidationTools, the magnifier's
// read) places itself again when it changes: a window's 'resize' event comes
// before the new fit does.
export const ChartFitContext = createContext<number>(1);

export function useChartFit(): number {
  return useContext(ChartFitContext);
}
