// Ambria FnB — cross-screen "is there unsaved work right now" registry.
//
// App.jsx's auto-reload-onto-a-new-build effect (see its own comment, near
// reloadToLatestRef) already waits for 2 minutes of idle time and no focused
// form field before silently reloading an open tab onto a new deploy — safe
// for every OTHER screen in this app, since every text field here saves on
// blur, so nothing typed is ever sitting unsaved for long. Menu Packages'
// editor (V98) broke that assumption: it now requires an explicit Save
// click instead of autosaving, so a package mid-edit can sit "dirty" for
// as long as the user is away from the keyboard, with real changes that
// would otherwise be silently discarded by a reload neither the idle check
// nor the user manually clicking "Update now" would know anything about.
//
// A screen with its own local "dirty, not yet saved" state calls
// setUnsavedWork(key, isDirty) whenever that state changes (true when
// something's unsaved, false once it's saved or discarded); hasUnsavedWork()
// is what both the automatic idle-reload check and the manual "Update now"
// banner button read before proceeding. Keyed (not a single boolean) so more
// than one screen, or more than one independent editor within a screen,
// can report at once without one clearing another's flag.
const flags = {};

export function setUnsavedWork(key, isDirty) {
  if (isDirty) flags[key] = true;
  else delete flags[key];
}

export function hasUnsavedWork() {
  return Object.keys(flags).length > 0;
}
