// Cloud save settings of this app. The cloud code itself is shared (types.ts, engine.ts, ...).
// Never rename the file or the keys: players who connected a cloud already have saves under them.

import { CHANGED, CHANGED_EVENT } from '../../platform/changes.ts';
import type { CloudConfig } from './types.ts';

// The ids come from the build (astro.config.ts): GOOGLE_CLIENT_ID and DROPBOX_APP_KEY.
declare const __GOOGLE_CLIENT_ID__: string | undefined;
declare const __DROPBOX_APP_KEY__: string | undefined;

export const cloudConfig: CloudConfig = {
  fileName: 'skyrenity-save.json',
  keys: { cloud: 'skyrenity-cloud', changed: CHANGED, pkce: 'skyrenity-dropbox-pkce' },
  events: { cloud: 'skyrenity:cloud', changed: CHANGED_EVENT },
  googleClientId: typeof __GOOGLE_CLIENT_ID__ === 'string' ? __GOOGLE_CLIENT_ID__ : '',
  dropboxAppKey: typeof __DROPBOX_APP_KEY__ === 'string' ? __DROPBOX_APP_KEY__ : '',
  // Registered with Dropbox exactly: https://kiarashfa.github.io/Skyrenity/user/ (with the last slash).
  redirectUri: () =>
    new URL(`${import.meta.env.BASE_URL}/user/`.replaceAll('//', '/'), location.origin).href,
  // Many thousands of flights; beyond that the browser would be busy with it for too long.
  maxBytes: 20_000_000,
};
