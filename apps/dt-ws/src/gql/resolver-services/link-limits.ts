/**
 * The limits of a request that sets link values. Their own file, so the module registry can hold the declared link keys
 * to the same per-link limit without importing the service, which imports the registry.
 */

/** The most links one request may set. */
export const MAX_LINKS = 500;
/** The most keys one link of a request may name. The link keys all loaded modules declare together are held to it. */
export const MAX_KEYS_PER_LINK = 32;
/** The longest id a request may give, model, holder or item. */
export const MAX_ID_LENGTH = 128;
