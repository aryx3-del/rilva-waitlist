export const DATE_ACTIVITIES = ['Coffee', 'Walk', 'Food', 'Arts & culture'];
export function localPlanTime(date, time) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(time)) return null;
  const [year, month, day] = date.split('-').map(Number), [hour, minute] = time.split(':').map(Number);
  const value = new Date(year, month - 1, day, hour, minute);
  if (value.getFullYear() !== year || value.getMonth() !== month - 1 || value.getDate() !== day || value.getHours() !== hour || value.getMinutes() !== minute) return null;
  return value.toISOString();
}
export function validateDatePlan(data, now = Date.now()) {
  if (!DATE_ACTIVITIES.includes(data.activity)) return 'Choose a date activity.';
  if (typeof data.venue !== 'string' || data.venue.trim().length < 2 || data.venue.trim().length > 100) return 'Enter a public venue name, up to 100 characters.';
  if (typeof data.city !== 'string' || data.city.trim().length < 2 || data.city.trim().length > 60) return 'Enter the city, up to 60 characters.';
  if (data.publicPlace !== true) return 'Confirm that this is a public meeting place.';
  const start = typeof data.startsAt === 'string' && /T.*(?:Z|[+-]\d{2}:\d{2})$/.test(data.startsAt) ? Date.parse(data.startsAt) : NaN;
  if (!Number.isFinite(start) || start < now + 10 * 60000 || start > now + 90 * 86400000) return 'Choose a time at least 10 minutes from now and within 90 days.';
  if (!Number.isInteger(data.budgetPerPerson) || data.budgetPerPerson < 0 || data.budgetPerPerson > 100000) return 'Enter an estimated budget per person from ₹0 to ₹100,000.';
  if (typeof data.note !== 'string' || data.note.length > 300) return 'Keep the shared note within 300 characters.';
  return '';
}
