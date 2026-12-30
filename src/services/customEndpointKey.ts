import { DEFAULT_STT, TITANIUM } from "../config/forkRuntime";
import { isTitaniumServiceUrl } from "../helpers/titanium/titaniumHosts";
import logger from "../utils/logger";
import { withHttpsScheme } from "../utils/urlUtils";
import { cleanupKeySource } from "./cleanupAuth";

/**
 * The bearer for a request to a custom endpoint, chosen by the address that request
 * goes to: our own hosts get the signed-in user's license ("" when signed out), any
 * other host the key stored for it. Never cached, so signing in or out takes effect on
 * the next request.
 */
export async function customEndpointKey(
  requestUrl: string | undefined,
  storedKey: string
): Promise<string> {
  const url = withHttpsScheme(requestUrl?.trim() ?? "");
  const source = cleanupKeySource({
    storedKey,
    baseUrl: url,
    isTitaniumService: isTitaniumServiceUrl(url, { DEFAULT_STT, TITANIUM }),
  });
  if (source !== "titanium") return storedKey;
  try {
    return (await window.electronAPI?.getTitaniumServiceKey?.(url)) || "";
  } catch (err) {
    logger.logReasoning("TITANIUM_KEY_IPC_ERROR", { error: (err as Error)?.message });
    return "";
  }
}
