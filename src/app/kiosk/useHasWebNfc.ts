import { useSyncExternalStore } from "react";

const noSubscribe = () => () => { };

/** Web NFC is only in Android Chrome; false while rendering on the server. */
export const useHasWebNfc = () => useSyncExternalStore(noSubscribe, () => "NDEFReader" in window, () => false);
