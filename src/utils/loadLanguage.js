// Loads the texts of a language and hands them to `show`. Call the returned function once
// another language is wanted: texts that arrive after that are ignored, so the last choice wins.
export function loadLanguage(load, show) {
  let wanted = true;
  load().then((file) => {
    if (wanted) show(file.default);
  });
  return () => {
    wanted = false;
  };
}
