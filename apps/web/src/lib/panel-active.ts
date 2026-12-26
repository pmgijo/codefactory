import { createContext, useContext } from "react";

/**
 * Whether the session on this part of the screen is the one you are working in. Split view
 * (§13) shows several sessions at once and marks all but one inactive, so only the active
 * session's composer takes focus and answers the dictation and model picker shortcuts.
 */
export const PanelActiveContext = createContext(true);

export const usePanelActive = (): boolean => useContext(PanelActiveContext);
