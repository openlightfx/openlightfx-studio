/** Drop a leading room name so lane labels are not "Living Room — Living Room FL". */
export function shortenBulbName(bulbName: string, roomName: string): string {
  const name = bulbName.trim();
  const room = roomName.trim();
  if (!name || !room) return name;
  const escaped = room.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const stripped = name.replace(new RegExp(`^${escaped}\\s*[-–—:]*\\s*`, 'i'), '').trim();
  return stripped || name;
}
