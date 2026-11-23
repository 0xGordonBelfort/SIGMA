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
