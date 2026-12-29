<script lang="ts">
  import { onMount } from 'svelte';
  import { cloudConfig } from '../lib/cloud/config.ts';
  import {
    cloudDot,
    cloudState,
    onCloudChange,
    PROVIDERS,
    type CloudState,
    type Provider,
  } from '../lib/cloud/state.ts';
  import type { SyncResult, SyncStatus } from '../lib/cloud/types.ts';

  interface Props {
    /** A flight goes on behind this page: connecting would leave it. */
    flying: boolean;
  }
  let { flying }: Props = $props();

  const ids = { google: cloudConfig.googleClientId, dropbox: cloudConfig.dropboxAppKey };
  const offered = (['google', 'dropbox'] as const).filter((p) => ids[p]);
  /** The code that talks to a cloud comes only when somebody wants it. */
  const cloud = () => import('../lib/cloud/index.ts');

  let link = $state.raw<CloudState | null>(null);
  let dot = $state<ReturnType<typeof cloudDot>>(null);
  let working = $state<SyncStatus['state']>('idle');
  let busy = $state(false);
  let news = $state('');
  let now = $state(Date.now());

  function read() {
    link = cloudState();
    dot = cloudDot(link);
    now = Date.now();
  }

  async function run(where: Provider, task: () => Promise<SyncResult<string>>) {
    busy = true;
    news = '';
    try {
      const { imported } = await task();
      news = imported ? `${imported} came in from ${PROVIDERS[where]}.` : '';
    } catch (e) {
      news = e instanceof Error ? e.message : 'That did not work. Try again.';
    }
    busy = false;
    read();
  }

  /** The hand is on the button: only now Google's own script is asked for. */
  const warm = (p: Provider) => {
    if (p === 'google' && !flying) void cloud().then((c) => c.loadGoogle().catch(() => {}));
  };
  async function connect(p: Provider) {
    const c = await cloud();
    if (p === 'dropbox') {
      busy = true;
      // This page is left for the one of Dropbox and comes back afterwards.
      return c.connectDropbox().catch((e: Error) => {
        news = e.message;
        busy = false;
      });
    }
    busy = true;
    const ready = await c.loadGoogle().catch((e: Error) => e);
    busy = false;
    if (ready instanceof Error) return void (news = ready.message);
    // The window of Google opens only right after a click.
    if (navigator.userActivation && !navigator.userActivation.isActive) {
      return void (news = 'Google is ready now. Press the button once more.');
    }
    await run('google', () => c.connectGoogle());
  }
  async function saveNow() {
    const where = link!.provider;
    // Without its lasting key Dropbox has to be connected anew.
    if (where === 'dropbox' && dot === 'auth') return connect('dropbox');
    await run(where, async () => (await cloud()).sync({ interactive: true }));
  }
  async function disconnect() {
    const where = PROVIDERS[link!.provider];
    busy = true;
    await (await cloud()).disconnect().catch(() => {});
    busy = false;
    news = `Disconnected. The save in your ${where} stays there until you delete it.`;
    read();
  }

  const ago = (at: string) => {
    const minutes = Math.round((now - Date.parse(at)) / 60_000);
    if (minutes < 1) return 'just now';
    if (minutes < 60) return `${minutes} min ago`;
    if (minutes < 24 * 60) return `${Math.round(minutes / 60)} h ago`;
    return `on ${new Date(at).toLocaleDateString('en-US', { month: 'long', day: 'numeric' })}`;
  };
  /** Google allows a page one hour at a time; after that it wants a click. */
  const expired = $derived(
    link?.provider === 'google' && !(link.token && link.token.expires > now),
  );
  const line = $derived.by(() => {
    if (!link) return '';
    if (busy || working === 'saving') return 'Saving';
    if (dot === 'auth') return `${PROVIDERS[link.provider]} wants you to sign in again`;
    if (link.problem === 'error') return 'It could not be reached. The next try comes by itself';
    if (dot === 'pending')
      return expired ? 'New things wait for a click' : 'New things are waiting';
    const at = link.syncedAt ?? link.savedAt;
    return at ? `Saved ${ago(at)}` : 'Connected';
  });

  onMount(() => {
    read();
    const stop = onCloudChange(read);
    const heard = (e: Event) => {
      const status = (e as CustomEvent<SyncStatus | undefined>).detail;
      if (status) working = status.state;
    };
    addEventListener(cloudConfig.events.cloud, heard);
    const tick = setInterval(() => (now = Date.now()), 20_000);
    // Dropbox sends the player back here with its answer in the address.
    const back = new URLSearchParams(location.search);
    if (back.has('state') && (back.has('code') || back.has('error'))) {
      void run('dropbox', async () => (await cloud()).finishDropbox());
    }
    return () => {
      stop();
      removeEventListener(cloudConfig.events.cloud, heard);
      clearInterval(tick);
    };
  });
</script>

{#if offered.length || link}
  <fieldset>
    <legend>In your own cloud</legend>
    {#if link}
      <div class="pack">
        <span>
          <b>{PROVIDERS[link.provider]}</b>
          <small>{link.account?.email || link.account?.name || 'Your account'}</small>
          <small class={[dot === 'auth' && 'warn']} role="status">{line}</small>
        </span>
        <span class="two">
          <button
            type="button"
            disabled={busy || (flying && dot === 'auth' && link.provider === 'dropbox')}
            onpointerdown={() => warm(link!.provider)}
            onclick={saveNow}
          >
            {dot === 'auth' ? 'Sign in' : 'Save now'}
          </button>
          <button type="button" disabled={busy} onclick={disconnect}>Disconnect</button>
        </span>
      </div>
    {:else}
      <div class="pack">
        <span>
          <b>Cloud save</b>
          <small>
            {flying
              ? 'End the flight first'
              : 'Every computer you connect gets the same flights and settings'}
          </small>
        </span>
        <span class="two">
          {#each offered as p (p)}
            <button
              type="button"
              disabled={busy || flying}
              aria-label={`Connect ${PROVIDERS[p]}`}
              onpointerdown={() => warm(p)}
              onclick={() => void connect(p)}>{PROVIDERS[p]}</button
            >
          {/each}
        </span>
      </div>
    {/if}
    <p class="aside" aria-live="polite">{news}</p>
  </fieldset>
{/if}

<style>
  fieldset {
    margin: 1.25rem 0;
  }
  legend {
    margin-bottom: 0.4rem;
    color: var(--quiet);
  }
  .pack {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 1rem;
    padding: 0.55rem 0;
    border-top: 1px solid var(--line);
  }
  .two {
    display: flex;
    flex-wrap: wrap;
    gap: 0.4rem;
    justify-content: flex-end;
  }
  small {
    display: block;
    color: var(--quiet);
  }
  .warn {
    color: var(--amber);
  }
  button {
    flex: none;
    padding: 0.35rem 0.9rem;
    border: 1px solid var(--line);
    border-radius: 0.3rem;
    cursor: pointer;
  }
  button:hover {
    background: var(--field);
  }
  button:disabled {
    opacity: 0.5;
    cursor: default;
  }
  .aside {
    color: var(--quiet);
  }
</style>
