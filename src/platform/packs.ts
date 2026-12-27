/** Where each pack of world data and models lives. A new pack is one more line here. */
const PUBLISHED: Record<string, string> = {
  bay: '/Skyrenity-region-bay/bay/',
  'bay-sample': '/Skyrenity-region-bay/bay-sample/',
  'assets-core': '/Skyrenity-assets-core/',
};

/** During development packs come from a folder on this computer, see scripts/pipeline. */
export const packAddress = (name: string): string =>
  import.meta.env.DEV ? `/world-data/${name}/` : (PUBLISHED[name] ?? `/${name}/`);
