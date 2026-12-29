// What this app saves to the cloud and how a cloud copy is merged in: flights, settings and the
// flight that waits (game/save.ts). Loaded on demand with the cloud code.

import { collect, joinIn, wordsOf } from '../../app/progress.ts';
import { readSave, sameSave, smallSave } from '../../game/save.ts';
import { CloudError } from './errors.ts';
import type { CloudAdapter } from './types.ts';

/** Fired on window when a sync brought in something from another computer. */
export const BROUGHT_IN = 'skyrenity:brought-in';

/** The summary is the text for the player: "2 new flights". */
export const adapter: CloudAdapter<string> = {
  async exportText() {
    const save = smallSave(await collect());
    const some = save.flights.length || Object.keys(save.settings).length;
    return some ? JSON.stringify(save) : null;
  },
  // Also with 'replace': a flight that is here is never thrown away.
  async importText(text) {
    const given = readSave(text);
    if (!given) throw new CloudError('unreadable');
    if (given === 'newer') {
      const error = new CloudError('failed');
      error.message =
        'Your cloud save was written by a newer version of Skyrenity. Reload the page, then try again.';
      throw error;
    }
    const { taken, both, changed } = await joinIn(given);
    if (changed) dispatchEvent(new CustomEvent(BROUGHT_IN));
    return { imported: wordsOf(taken), localAhead: !sameSave(smallSave(both), smallSave(given)) };
  },
};
