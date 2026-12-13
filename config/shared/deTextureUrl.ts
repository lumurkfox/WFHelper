/** Share the Public Export URL rules so both image fallback paths resolve the same texture. */
export function deTextureUrl(texture: string): string {
  return "https://content.warframe.com/PublicExport" + encodeURI(texture);
}
