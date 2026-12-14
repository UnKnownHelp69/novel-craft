// A scene's date is a day in the story, independent of the computer's time zone.
export function validDate(day) {
  if (typeof day !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(day) || day.startsWith('0000')) return false;
  const date = new Date(day);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === day;
}

export const validTime = value => typeof value === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value);

// If no clock time is specified, use the existing time-of-day chip. Keep
// manuscript order for ties and undated scenes. Never sort the novel itself.
const approximate = new Map([
  ['dawn', '05:00'], ['morning', '09:00'], ['afternoon', '13:00'],
  ['evening', '18:00'], ['dusk', '20:00'], ['night', '23:00']
]);

export function chronology(entries) {
  const key = ({ scene }) => scene.storyDate
    ? scene.storyDate + (scene.storyTime || approximate.get(scene.timeOfDay) || '99:99')
    : '~';
  return entries.slice().sort((a, b) => key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0);
}
