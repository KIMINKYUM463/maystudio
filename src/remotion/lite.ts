import { createContext, useContext } from "react";

/** True inside a phone preview: heavy full-frame effects (blur, color filters) are left out. Renders never set it. */
export const LiteContext = createContext(false);

export const useLite = () => useContext(LiteContext);
