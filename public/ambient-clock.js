// A winter date is still clear unless the visitor explicitly chooses snow.
export function landscape(choice) {
  if (choice === 'snow') return { cycle: 'winter', weather: 'snow' };
  return { cycle: choice, weather: 'sun' };
}

// Local civil time changes only the scenery. Site dates and postmarks use their own clock.
export function sceneryAt(date, weather) {
  const cycle = ['winter', 'spring', 'summer', 'autumn'][Math.floor((date.getMonth() + 1) % 12 / 3)];
  return { ...landscape(weather === 'snow' ? 'snow' : cycle), ...lightAt(date) };
}

function lightAt(date) {
  const minute = date.getHours() * 60 + date.getMinutes();
  if (minute < 300 || minute >= 1140) return { light: 'night', night: 1, twilight: 0 };
  if (minute >= 420 && minute < 1020) return { light: 'day', night: 0, twilight: 0 };
  // Traverse the same colour stops in reverse at dawn.
  const morning = minute < 420;
  const elapsed = morning ? 420 - minute : minute - 1020;
  return {
    light: morning ? 'dawn' : 'dusk',
    twilight: Math.min(1, elapsed / 60), night: Math.max(0, elapsed / 60 - 1)
  };
}
